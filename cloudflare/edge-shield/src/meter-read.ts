import type { Env } from './lib';
import { json } from './lib';
import { applyOwnHeaders } from './security';
import { bandwidthCommand } from './bandwidth-client';

// Separate capability: the credential is never accepted by authorizeAdmin.
export async function handleMeterRead(request: Request, env: Env): Promise<Response> {
  const respond = (body: unknown, status = 200, extra: Record<string, string> = {}) =>
    applyOwnHeaders(json(body, status, extra));
  if (request.method !== 'GET') return respond({ error: 'method_not_allowed' }, 405, { Allow: 'GET' });

  const expected = env.METER_READ_TOKEN_SHA256;
  if (!expected || !/^[a-f0-9]{64}$/.test(expected)) {
    return respond({ error: 'meter_read_not_configured' }, 503);
  }
  const auth = request.headers.get('Authorization') ?? '';
  if (!/^Bearer [a-f0-9]{64}$/.test(auth)) return respond({ error: 'invalid_token' }, 401);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(auth.slice(7)));
  const expectedBytes = Uint8Array.from({ length: 32 }, (_, i) => Number.parseInt(expected.slice(i * 2, i * 2 + 2), 16));
  if (!crypto.subtle.timingSafeEqual(digest, expectedBytes)) {
    return respond({ error: 'invalid_token' }, 401);
  }
  try {
    // Status is a non-persisting Durable Object action, never an origin fetch.
    const status = await bandwidthCommand(env, { kind: 'status' });
    return respond({
      ...status,
      discretionaryRemainingBytes: status.quotaHold ? 0 : Math.max(0, status.targetBytes - status.estimatedBytes),
      recoveryRemainingBytes: status.quotaHold ? 0 : Math.max(0, status.limitBytes - status.estimatedBytes),
    });
  } catch {
    return respond({ error: 'bandwidth_governor_unavailable' }, 503);
  }
}
