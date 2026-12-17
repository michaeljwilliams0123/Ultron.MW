import type { Env } from "./lib";

export function versionId(env: Env): string | null {
  const id = env.EDGE_VERSION?.id;
  return id && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id) ? id : null;
}

// No origin, database, account lookup, client script or background polling.
export function edgeStatus(request: Request, env: Env): Response {
  const headers = {
    "Cache-Control": "no-store",
    "Content-Type": "text/html; charset=utf-8",
    "X-Robots-Tag": "noindex, nofollow",
  };
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response(null, { status: 405, headers: { ...headers, Allow: "GET, HEAD" } });
  }
  if (request.method === "HEAD") return new Response(null, { headers });
  const now = new Date().toISOString();
  return new Response(`<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Ultron.MW · Edge status</title>
<style>
body{margin:0;background:#091521;color:#eaf3ff;font:16px/1.55 system-ui,sans-serif}
main{max-width:42rem;margin:10vh auto;padding:1.4rem}
header,nav{display:flex;flex-wrap:wrap;gap:1.2rem;align-items:center}
header{justify-content:space-between;font-weight:650}
h1{font-size:clamp(2rem,7vw,3.6rem);line-height:1.1;margin:3rem 0 1rem;letter-spacing:-.045em}
h1:before{content:"";display:inline-block;width:.38em;height:.38em;background:#5fe5b5;border-radius:50%;margin-right:.35em;vertical-align:middle}
p,dt{color:#aebfd3}dl{margin:2rem 0;border-block:1px solid #32475c;padding-bottom:1rem}
dt{font-size:.85rem;margin-top:1rem}dd{margin:0;overflow-wrap:anywhere;font:1rem/1.6 monospace}
a{color:#83dfff;text-underline-offset:4px}a:focus-visible{outline:3px solid white}
</style><main>
<header>Ultron.MW <a href="/__ultron/status">Refresh</a></header>
<h1>Edge responding</h1>
<p>Cloudflare served this page directly. Scheduler, database and agent health are checked separately.</p>
<dl><dt>Observed at (UTC)</dt><dd>${now}</dd>
<dt>Worker version</dt><dd>${versionId(env) ?? "Unavailable"}</dd></dl>
<nav><a href="/__ultron/health">JSON response</a><a href="https://github.com/michaeljwilliams0123/Ultron.MW/actions">GitHub Actions</a><a href="/council-room">Council room</a></nav>
</main></html>`, { headers });
}
