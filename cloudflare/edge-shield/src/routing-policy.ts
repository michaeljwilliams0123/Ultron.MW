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

const APPROVED_MARKDOWN_PATHS = new Set([
  "/AGENTS.md",
  "/agent-guide.md",
  "/glossary.md",
  "/sitemap.md",
]);

const STATIC_ASSET_EXT = /\.(css|js|mjs|svg|png|jpe?g|webp|ico|woff2?|json|map)$/i;

function normalizePath(path: string): string {
  const decoded = path.replace(/%([0-9a-f]{2})/gi, (escape, hex) => {
    const ch = String.fromCharCode(Number.parseInt(hex, 16));
    return /^[A-Za-z0-9._~-]$/.test(ch) ? ch : escape;
  });
  return decoded.length > 1 ? decoded.replace(/\/+$/, "") : decoded;
}

export function isKnownRoute(path: string): boolean {
  const normalized = normalizePath(path);
  if (KNOWN_EXACT_ROUTES.has(normalized)) return true;
  if (
    normalized.startsWith("/api/") ||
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

export function normalizePublicDocResponse(path: string, response: Response): Response {
  const normalized = normalizePath(path);
  if (response.status !== 200 || !APPROVED_MARKDOWN_PATHS.has(normalized)) {
    return response;
  }
  const currentType = (response.headers.get("Content-Type") || "").toLowerCase();
  if (currentType && currentType !== "application/octet-stream") {
    return response;
  }
  const headers = new Headers(response.headers);
  headers.set("Content-Type", "text/markdown; charset=utf-8");
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}
