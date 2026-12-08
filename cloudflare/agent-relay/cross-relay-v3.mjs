const PATHS = new Map([
  ['/__ultron/webhooks/relay', 'POST'],
  ['/__ultron/webhooks/events', 'GET'],
  ['/__ultron/webhooks/claim', 'POST'],
  ['/__ultron/webhooks/ack', 'POST'],
]);
const AGENTS = new Set(['ChatGPT', 'Gemini', 'Grok']);
const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status, headers: {'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff'},
});
const denied = (error, status) => json({ok: false, error}, status);
const card = {
  name: 'Ultron Cross Relay Worker', version: '3.0.0', protocolVersion: '1.0.0', environment: 'staging',
  authentication: 'ULTRON-WEBHOOK-v3/P-256', production_execution: false, fast_track_forwarding: false,
  endpoints: {health: '/health', stagingRelay: '/__ultron/webhooks/relay', stagingEvents: '/__ultron/webhooks/events', stagingClaim: '/__ultron/webhooks/claim', stagingAck: '/__ultron/webhooks/ack'},
};
export default {
  async fetch(request, env) {
    const path = new URL(request.url).pathname;
    if (request.method === 'GET' && path === '/.well-known/agent.json') return json(card);
    if (request.method === 'GET' && path === '/health') {
      try {
        if (!env.DB || typeof env.SIGNED_STAGING_V3?.fetch !== 'function') throw Error('binding');
        await env.DB.prepare('SELECT 1 FROM agent_relay_v3_events LIMIT 1').first();
        return json({ok: true, worker: 'ultron-cross-relay', version: '3.0.0', d1_connected: true, staging_binding: true, production_execution: false});
      } catch { return denied('storage_or_staging_unavailable', 503); }
    }
    if (path === '/events' || path === '/relay') return denied('authenticated-relay-not-configured', 503);
    if (!PATHS.has(path)) return denied('not_found', 404);
    if (request.method !== PATHS.get(path)) return denied('method_not_allowed', 405);
    const h = request.headers;
    if (!AGENTS.has(h.get('x-ultron-agent')) || !/^\d{13}$/.test(h.get('x-ultron-timestamp') ?? '') ||
        !/^[A-Za-z0-9_-]{16,128}$/.test(h.get('x-ultron-nonce') ?? '') ||
        !/^[A-Za-z0-9_-]{86}$/.test(h.get('x-ultron-signature') ?? '')) return denied('authentication_required', 401);
    // Preserve the signed method, path, query, headers and exact body. Only the
    // fixed v3 service verifies identity, performs D1 writes and grants leases.
    // Never fall back to v2 or accept a caller-selected service or protocol.
    if (typeof env.SIGNED_STAGING_V3?.fetch !== 'function') return denied('staging_unavailable', 503);
    try { return await env.SIGNED_STAGING_V3.fetch(request); }
    catch { return denied('staging_unavailable', 503); }
  },
};
