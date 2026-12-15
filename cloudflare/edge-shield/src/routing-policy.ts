const KNOWN_EXACT_ROUTES = new Set([
  "/",
  "/index.html",
  "/council-room",
  "/council-room.html",
  "/workspace",
  "/workspace.html",
  "/monitoring",
  "/monitoring.html",
  "/connectors",
  "/connectors.html",
  "/agent-federation",
  "/agent-federation.html",
  "/repair-operations",
  "/repair-operations.html",
  "/passkey-owner",
  "/passkey-owner.html",
  "/github-pr-comment-canary",
  "/github-pr-comment-canary.html",
  "/local-workbooks",
  "/local-workbooks.html",
  "/owner-mobile",
  "/owner-mobile.html",
  "/execution-canary",
  "/execution-canary.html",
  "/browser-write-acceptance",
  "/browser-write-acceptance.html",
  "/release-owner",
  "/release-owner.html",
  "/agent-guide",
  "/agent-guide.html",
  "/AGENTS.md",
  "/agent-guide.md",
  "/glossary.md",
  "/sitemap.md",
  "/sitemap.xml",
  "/robots.txt",
  "/llms.txt",
  "/llms-full.txt",
  "/favicon.svg",
  "/.well-known/oauth-protected-resource/mcp",
]);

const STATIC_ASSET_EXT = /\.(css|js|mjs|svg|png|jpe?g|webp|ico|woff2?|json|map)$/i;

const UNRESERVED_ASCII = /^[A-Za-z0-9._~-]$/;
const HEX_PAIR = /^[0-9a-f]{2}$/i;

function normalizePath(path: string): string {
  let decoded = "";
  for (let i = 0; i < path.length; i += 1) {
    if (path[i] === "%" && i + 2 < path.length) {
      const hex = path.slice(i + 1, i + 3);
      if (HEX_PAIR.test(hex)) {
        const ch = String.fromCharCode(Number.parseInt(hex, 16));
        if (UNRESERVED_ASCII.test(ch)) {
          decoded += ch;
          i += 2;
          continue;
        }
      }
    }
    decoded += path[i];
  }
  return decoded.length > 1 ? decoded.replace(/\/+$/, "") : decoded;
}

export function isOriginOnlyPath(path: string): boolean {
  const normalized = normalizePath(path);
  return (
    normalized === "/api" ||
    normalized.startsWith("/api/") ||
    normalized.startsWith("/__hatchable/") ||
    normalized === "/mcp" ||
    normalized.startsWith("/mcp/") ||
    normalized.startsWith("/__ultron/")
  );
}

export function isStaticAssetCandidate(path: string, method: string): boolean {
  if (method !== "GET" && method !== "HEAD") return false;
  if (normalizePath(path).startsWith("/.well-known/oauth-protected-resource/")) return false;
  return isKnownRoute(path) && !isOriginOnlyPath(path);
}

export function isKnownRoute(path: string): boolean {
  const normalized = normalizePath(path);
  if (KNOWN_EXACT_ROUTES.has(normalized)) return true;
  if (
    normalized === "/api" ||
    normalized.startsWith("/api/") ||
    normalized.startsWith("/__hatchable/") ||
    normalized === "/mcp" ||
    normalized.startsWith("/mcp/") ||
    normalized.startsWith("/__ultron/") ||
    normalized.startsWith("/core/") ||
    normalized.startsWith("/vendor/")
  ) {
    return true;
  }
  if (!normalized.startsWith("/.well-known/") && !normalized.slice(1).includes("/") && STATIC_ASSET_EXT.test(normalized)) {
    return true;
  }
  return false;
}

export function unknownRouteResponse(path: string, method: string): Response | null {
  if (isKnownRoute(path)) return null;
  return new Response(method === "HEAD" ? null : JSON.stringify({ error: "not_found" }), {
    status: 404,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex, nofollow",
    },
  });
}
