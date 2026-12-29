/**
 * Ultron.MW — Material Router Bindings & Adapters
 *
 * Zero-dependency ESM bindings connecting `ultron-router-scaffold.mjs` to:
 *   1. GitHub Webhook HMAC-SHA256 verification (constant-time `timingSafeEqual`)
 *   2. Neon Postgres parameterized SQL builders (`$1..$N`, zero interpolation)
 *   3. MCP-UI App Resource descriptors (`text/html;profile=mcp-app`)
 *   4. Chrome Built-in AI / Gemini Nano (`LanguageModel`) local triage hook
 *   5. Cloudflare Workers `fetch` + `scheduled` edge handler factory
 */

import { createHmac, timingSafeEqual } from 'node:crypto';
import {
  UltronBrainRouter,
  classifyRiskTier,
  inspectRuntimeHealth,
} from './ultron-router-scaffold.mjs';

/**
 * Verify GitHub `X-Hub-Signature-256` header using constant-time comparison.
 */
export function verifyGitHubSignature(rawBody, signatureHeader, secret) {
  if (!secret || typeof secret !== 'string') {
    return { valid: false, reason: 'missing_secret' };
  }
  if (!signatureHeader || typeof signatureHeader !== 'string' || !signatureHeader.startsWith('sha256=')) {
    return { valid: false, reason: 'missing_or_malformed_header' };
  }
  const bodyBuf = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(String(rawBody ?? ''), 'utf8');
  const expectedHex = createHmac('sha256', secret).update(bodyBuf).digest('hex');
  const providedHex = signatureHeader.slice('sha256='.length).trim().toLowerCase();

  if (!/^[0-9a-f]{64}$/.test(providedHex)) {
    return { valid: false, reason: 'invalid_hex_digest' };
  }
  const a = Buffer.from(expectedHex, 'hex');
  const b = Buffer.from(providedHex, 'hex');
  const match = a.length === b.length && timingSafeEqual(a, b);
  return { valid: match, reason: match ? 'verified' : 'signature_mismatch' };
}

/**
 * Parameterized INSERT for `public.brain_tunnel_ingests` (idempotent via ON CONFLICT DO NOTHING).
 */
export function buildIngestInsertSql(record) {
  const { event } = record;
  return {
    text: `INSERT INTO public.brain_tunnel_ingests (
  idempotency_key, correlation_id, source, channel, event_type, source_id,
  authority, authority_rank, risk_tier, lane, status,
  estimated_cost_usd, estimated_bw_mb, payload, observed_at, updated_at
) VALUES (
  $1, $2, $3, $4, $5, $6,
  $7, $8, $9, $10, $11,
  $12, $13, $14::jsonb, $15::timestamptz, NOW()
)
ON CONFLICT (idempotency_key) DO NOTHING
RETURNING idempotency_key, status, lane;`,
    values: [
      record.idempotencyKey,
      record.correlationId,
      event.source,
      event.channel,
      event.eventType,
      event.sourceId,
      event.authority,
      event.authorityRank,
      record.tier,
      record.lane,
      record.status,
      event.estimatedCostUsd,
      event.estimatedBandwidthMb,
      JSON.stringify(event.payload),
      event.observedAt,
    ],
  };
}

/**
 * Authority-guarded UPSERT for `public.brain_absorption_index`.
 */
export function buildAbsorptionUpsertSql(entry) {
  return {
    text: `INSERT INTO public.brain_absorption_index (
  topic_key, authority, authority_rank, summary, source_id, evidence_digest, observed_at, updated_at
) VALUES ($1, $2, $3, $4, $5, $6, $7::timestamptz, NOW())
ON CONFLICT (topic_key) DO UPDATE SET
  authority = EXCLUDED.authority,
  authority_rank = EXCLUDED.authority_rank,
  summary = EXCLUDED.summary,
  source_id = EXCLUDED.source_id,
  evidence_digest = EXCLUDED.evidence_digest,
  observed_at = EXCLUDED.observed_at,
  updated_at = NOW()
WHERE EXCLUDED.authority_rank >= public.brain_absorption_index.authority_rank
RETURNING topic_key, authority_rank;`,
    values: [
      entry.topicKey,
      entry.authority,
      entry.authorityRank,
      entry.summary,
      entry.sourceId,
      entry.digest,
      entry.observedAt,
    ],
  };
}

/**
 * Atomic single-winner lease claim SQL for `public.brain_router_dispatch_leases`.
 */
export function buildLeaseClaimSql(workerId, ttlSeconds = 300, idempotencyKey) {
  return {
    text: `INSERT INTO public.brain_router_dispatch_leases (
  idempotency_key, owner_worker, claimed_at, lease_expires_at
) VALUES (
  $1, $2, NOW(), NOW() + ($3 * INTERVAL '1 second')
)
ON CONFLICT (idempotency_key) DO UPDATE SET
  fencing_token = nextval(pg_get_serial_sequence('public.brain_router_dispatch_leases', 'fencing_token')),
  owner_worker = EXCLUDED.owner_worker,
  claimed_at = NOW(),
  lease_expires_at = EXCLUDED.lease_expires_at
WHERE public.brain_router_dispatch_leases.lease_expires_at < NOW()
RETURNING idempotency_key, fencing_token, owner_worker, lease_expires_at;`,
    values: [idempotencyKey, workerId, ttlSeconds],
  };
}

/**
 * Build an MCP Apps spec-compliant UIResource descriptor (`text/html;profile=mcp-app`)
 * compatible with `@mcp-ui/server` / `@mcp-ui/client` AppRenderer.
 */
export function buildMcpUiResource(record) {
  const safeTitle = escapeHtml(record.event.payload?.summary || `${record.event.source}:${record.event.eventType}`);
  const safeLane = escapeHtml(record.lane);
  const safeStatus = escapeHtml(record.status);
  const safeTier = escapeHtml(record.tier);
  const safeCorr = escapeHtml(record.correlationId);

  return {
    uri: `ultron://ui/router/${record.correlationId}`,
    mimeType: 'text/html;profile=mcp-app',
    _meta: {
      ui: {
        resourceUri: `ultron://ui/router/${record.correlationId}`,
        lane: record.lane,
        tier: record.tier,
        requiresOwner: Boolean(record.requiresOwner),
      },
    },
    text: `<article data-correlation-id="${safeCorr}" data-tier="${safeTier}"><h3>${safeTitle}</h3><p>Lane: ${safeLane} | Status: ${safeStatus}</p></article>`,
  };
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Zero-cost client-side triage via Chrome Built-in AI (`LanguageModel` / Gemini Nano).
 * Falls back deterministically to `classifyRiskTier` when Nano is unavailable.
 */
export async function triageWithNanoLocal(event, globalScope = globalThis) {
  const deterministicTier = classifyRiskTier(event);
  const lm = globalScope?.LanguageModel;

  if (!lm || typeof lm.availability !== 'function' || typeof lm.create !== 'function') {
    return { engine: 'deterministic_fallback', tier: deterministicTier, nanoAvailable: false };
  }

  try {
    const availability = await lm.availability();
    if (availability !== 'available' && availability !== 'readily') {
      return { engine: 'deterministic_fallback', tier: deterministicTier, nanoAvailable: false, availability };
    }

    const session = await lm.create({
      samplingMode: 'most-predictable',
      expectedInputs: [{ type: 'text', languages: ['en'] }],
      expectedOutputs: [{ type: 'text', languages: ['en'] }],
    });
    const prompt = `Classify risk tier (tier0_read, tier1_docs, tier2_runtime, tier3_privileged) for: ${event.eventType} ${event.payload?.summary || ''}`;
    const raw = String(await session.prompt(prompt)).trim();
    const validTiers = ['tier0_read', 'tier1_docs', 'tier2_runtime', 'tier3_privileged'];
    const nanoTier = validTiers.find((t) => raw.includes(t)) || deterministicTier;

    // Safety invariant: Nano may escalate risk tier, never downgrade below deterministic guard.
    const tierOrder = { tier0_read: 0, tier1_docs: 1, tier2_runtime: 2, tier3_privileged: 3 };
    const finalTier = tierOrder[nanoTier] > tierOrder[deterministicTier] ? nanoTier : deterministicTier;

    if (typeof session.destroy === 'function') session.destroy();
    return { engine: 'chrome_nano', tier: finalTier, deterministicTier, nanoAvailable: true };
  } catch (err) {
    return {
      engine: 'deterministic_fallback',
      tier: deterministicTier,
      nanoAvailable: false,
      error: String(err?.message || err),
    };
  }
}

/**
 * Create a Cloudflare Workers-compatible `{ fetch, scheduled }` handler wrapping
 * `UltronBrainRouter` with HMAC-verified webhook ingestion and cron watchdog ticks.
 */
export function createEdgeRouterHandler(options = {}) {
  const router = options.router || new UltronBrainRouter();
  const webhookSecret = options.webhookSecret || '';

  return {
    router,

    async fetch(request) {
      const url = new URL(request.url);

      if (request.method === 'GET' && url.pathname === '/health') {
        return jsonResponse(200, { ok: true, snapshot: router.snapshot() });
      }

      if (request.method === 'POST' && url.pathname === '/tunnel/github') {
        const rawBody = await request.text();
        const sig = request.headers.get('x-hub-signature-256') || '';
        const verified = verifyGitHubSignature(rawBody, sig, webhookSecret);
        if (!verified.valid) {
          return jsonResponse(401, { ok: false, error: verified.reason });
        }
        const body = JSON.parse(rawBody);
        const result = router.ingest({
          source: 'github',
          channel: request.headers.get('x-github-event') || 'webhook',
          eventType: body.eventType || 'pr_remediate',
          sourceId: request.headers.get('x-github-delivery') || body.id || '',
          authority: 'live_provider',
          targetBranch: body.targetBranch || null,
          targetPr: Number.isInteger(body.targetPr) ? body.targetPr : null,
          payload: body,
        });
        return jsonResponse(result.duplicate ? 200 : 202, {
          ok: true,
          duplicate: result.duplicate,
          uiResource: result.record ? buildMcpUiResource(result.record) : null,
          sql: result.record ? buildIngestInsertSql(result.record) : null,
        });
      }

      return jsonResponse(404, { ok: false, error: 'not_found' });
    },

    async scheduled(event, runtimeSnapshot = {}) {
      const findings = inspectRuntimeHealth({
        ...runtimeSnapshot,
        nowIso: event?.scheduledTime ? new Date(event.scheduledTime).toISOString() : new Date().toISOString(),
      });
      const ingested = findings.map((f) => router.ingest(f));
      return { findingsCount: findings.length, ingestedCount: ingested.filter((r) => r.accepted).length, snapshot: router.snapshot() };
    },
  };
}

function jsonResponse(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
}
