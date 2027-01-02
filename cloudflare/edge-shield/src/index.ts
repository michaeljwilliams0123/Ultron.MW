import type { EdgeEvent, Env } from "./lib";
import { json, withHeader } from "./lib";
import { handleAdmin } from "./admin";
import { edgeStatus, versionId } from "./edge-status";
import { handleGithubWebhook } from "./webhooks";
import { handleQueue } from "./queue";
import { dispatchSchedulerWake } from "./scheduler-wakeup";
import { readSchedulerMain } from "./scheduler-github";
import { observeNativeRelease } from "./native-release-readback";
import { runNeonHour, schedulerFire } from "./neon-hourly.mjs";
import { proxyToOrigin } from "./proxy";
import { unsupportedDiscoveryResponse } from "./discovery-policy";
import { isStaticAssetCandidate, unknownRouteResponse } from "./routing-policy";
import {
  applyOwnHeaders,
  applyProxyHeaders,
  applyUiAssetHeaders,
  authorizeAdmin,
  enforceRateLimit,
  policyFor,
  verifyStreamToken,
} from "./security";
import { ReleaseProofWorkflow } from "./workflows/release-proof";
import { StreamHub } from "./durable/stream-hub";
import { RateLimiter } from "./durable/rate-limiter";

export { ReleaseProofWorkflow, StreamHub, RateLimiter };

const publicMarkdownPaths = new Set(["/AGENTS.md", "/agent-guide.md", "/glossary.md", "/sitemap.md"]);

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;
    const discovery = unsupportedDiscoveryResponse(path, request.method);
    if (discovery) return applyOwnHeaders(discovery);
    const unknown = unknownRouteResponse(path, request.method);
    if (unknown) return applyOwnHeaders(unknown);
    if (path === "/__ultron/status") return applyOwnHeaders(edgeStatus(request, env));
    if (path === "/__ultron/health") {
      const headers: Record<string, string> = { Vary: "Origin" };
      if (request.headers.get("Origin") === "https://michaeljwilliams0123.github.io") {
        headers["Access-Control-Allow-Origin"] = "https://michaeljwilliams0123.github.io";
      }
      return applyOwnHeaders(
        json({
          ok: true,
          service: "ultron-edge-shield",
          environment: env.ENVIRONMENT,
          versionId: versionId(env),
          ts: new Date().toISOString(),
        }, 200, headers),
      );
    }
    if (path === "/__ultron/webhooks/github") {
      if (request.method !== "POST") {
        return applyOwnHeaders(json({ error: "method_not_allowed" }, 405));
      }
      return handleGithubWebhook(request, env);
    }
    if (path.startsWith("/__ultron/admin")) return handleAdmin(request, env, ctx);
    // Internal readback is called directly by the Workflow, never via the public proxy.
    if (path === "/api/brain/release-proof-edge" || path === "/api/brain/release-authorization-wakeup" || path === "/api/brain/scheduler-edge-wakeup") return applyOwnHeaders(json({error:"not_found"},404));
    const policy = policyFor(path);
    if (policy) {
      const verdict = await enforceRateLimit(request, env, policy);
      if (!verdict.allowed) {
        return applyOwnHeaders(
          json({ error: "rate_limited", retryAfter: verdict.retryAfter }, 429, {
            "Retry-After": String(verdict.retryAfter),
          }),
        );
      }
    }
    if (path === "/api/brain/release-proof") {
      if (request.method !== "GET" && request.method !== "HEAD") {
        return applyOwnHeaders(json({ error: "method_not_allowed" }, 405, { Allow: "GET, HEAD" }));
      }
      const proof = await observeNativeRelease(env);
      const status = proof.status === "verified" ? 200 : proof.status === "blocked" ? 409 : 503;
      return applyOwnHeaders(request.method === "HEAD"
        ? new Response(null, { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } })
        : json(proof, status));
    }
    if (path.startsWith("/__ultron/stream")) return handleStream(request, env);
    if (
      env.ASSETS &&
      path.replace(/\/+$/, "") === "/.well-known/oauth-protected-resource/mcp" &&
      (request.method === "GET" || request.method === "HEAD")
    ) {
      const assetResponse = await env.ASSETS.fetch(
        new Request(request.url, { method: "GET", headers: request.headers }),
      );
      if (assetResponse.status === 200) {
        const metadata = (await assetResponse.json()) as Record<string, unknown>;
        metadata.resource = `${url.origin}/mcp`;
        return applyProxyHeaders(
          new Response(request.method === "HEAD" ? null : JSON.stringify(metadata), {
            status: 200,
            headers: {
              "Content-Type": "application/json; charset=utf-8",
              "Cache-Control": "no-store",
            },
          }),
          env,
        );
      }
    }
    if (env.ASSETS && isStaticAssetCandidate(path, request.method)) {
      const assetResponse = await env.ASSETS.fetch(request);
      if (assetResponse.status >= 200 && assetResponse.status < 400) {
        const assetType = assetResponse.headers.get("Content-Type")?.trim().toLowerCase();
        const isPublicMarkdownAsset =
          publicMarkdownPaths.has(path) &&
          assetResponse.status === 200 &&
          (!assetType || assetType === "application/octet-stream");
        const normalizedAsset = isPublicMarkdownAsset
          ? withHeader(assetResponse, "Content-Type", "text/markdown; charset=utf-8")
          : assetResponse;
        return applyUiAssetHeaders(withHeader(normalizedAsset, "X-Ultron-Assets", "HIT"), env);
      }
    }
    const response = await proxyToOrigin(request, env, ctx);
    const originType = response.headers.get("Content-Type")?.trim().toLowerCase();
    const isPublicMarkdown =
      (request.method === "GET" || request.method === "HEAD") &&
      publicMarkdownPaths.has(path) &&
      response.status === 200 &&
      originType === "application/octet-stream";
    return applyProxyHeaders(
      isPublicMarkdown ? withHeader(response, "Content-Type", "text/markdown; charset=utf-8") : response,
      env,
    );
  },
  async queue(batch: MessageBatch<EdgeEvent>, env: Env): Promise<void> {
    await handleQueue(batch, env);
  },
  async scheduled(c: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    if (c.cron === "17 * * * *") {
      // Rollback is an explicit, mutually exclusive choice. Never fall back on an error.
      if (env.ULTRON_SCHEDULER_TARGET === "hatchable-rollback" &&
          !env.NEON_SCHEDULER_WRITER && !env.NEON_SCHEDULER_EPOCH) {
        ctx.waitUntil(dispatchSchedulerWake(c.scheduledTime, env));
        return;
      }
      ctx.waitUntil(runNeonHour(schedulerFire(c.scheduledTime), env, () => readSchedulerMain(env), async connectionString => {
        const { Client } = await import("pg");
        const client = new Client({connectionString,connectionTimeoutMillis:5000,query_timeout:6000});
        try { await client.connect(); return client; }
        catch { await client.end().catch(() => {}); throw Error("scheduler-connect-failed"); }
      }));
      return;
    }
    if (c.cron !== "0 */6 * * *" || !env.RELEASE_PROOF) return;
    ctx.waitUntil(
      env.RELEASE_PROOF.create({ params: { mode: "watch", reason: "cron" } }),
    );
  },
};

async function handleStream(request: Request, env: Env): Promise<Response> {
  if (!env.STREAM_HUB) {
    return applyOwnHeaders(json({ error: "streaming_unavailable" }, 503));
  }
  const parts = new URL(request.url).pathname.split("/").filter(Boolean);
  const channel = parts[2] ?? "default";
  const action = parts[3] ?? "";
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(channel)) {
    return applyOwnHeaders(json({ error: "invalid_channel" }, 400));
  }
  if (action === "publish") {
    const auth = authorizeAdmin(request, env);
    if (!auth.ok) return applyOwnHeaders(json({ error: auth.reason }, auth.status));
  } else if (action === "ws" || action === "sse") {
    if (!env.STREAM_TOKEN_SECRET) {
      return applyOwnHeaders(json({ error: "stream_token_secret_not_configured" }, 503));
    }
    const token = new URL(request.url).searchParams.get("token");
    if (!(await verifyStreamToken(env.STREAM_TOKEN_SECRET, channel, token))) {
      return applyOwnHeaders(json({ error: "invalid_stream_token" }, 401));
    }
  } else {
    return applyOwnHeaders(json({ error: "not_found" }, 404));
  }
  const stub = env.STREAM_HUB.get(env.STREAM_HUB.idFromName(channel));
  return stub.fetch(request);
}
