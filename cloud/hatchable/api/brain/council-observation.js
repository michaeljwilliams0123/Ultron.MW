import { db } from 'hatchable';
import { verifyCouncilOidc, verifyCouncilWorkerOidc, verifyCouncilGateOidc } from 'lib/council-oidc.js';
import {
  issueObservationAttempt,
  revokeObservationAttempt,
  recordObservation,
  readObservation
} from 'lib/council-observation-ingress.js';

export const access = 'public';
export const methods = ['POST'];

function response(res, status, value) {
  return res.status(status).json({ schema: 'ultron.council-observation.v1', ...value });
}

export default async function handler(req, res) {
  let raw = null;
  try {
    raw = typeof req.rawBody === 'string' ? req.rawBody :
      req.rawBody instanceof Uint8Array ? new TextDecoder('utf-8', { fatal: true }).decode(req.rawBody) : null;
  } catch {
    raw = null;
  }
  if (!raw || raw.length > 60000) return response(res, 400, { ok: false, error: 'request-invalid' });

  const header = req.headers?.authorization || req.headers?.Authorization;
  if (typeof header !== 'string' || !header.startsWith('Bearer ')) {
    return response(res, 403, { ok: false, error: 'oidc-required' });
  }
  let identity = null;
  for (const verifier of [verifyCouncilOidc, verifyCouncilWorkerOidc, verifyCouncilGateOidc]) {
    try { identity = await verifier({ token: header.slice(7), rawBody: raw }); break; }
    catch { /* each trusted workflow has a disjoint, pinned OIDC claim set */ }
  }
  if (!identity) return response(res, 403, { ok: false, error: 'oidc-invalid' });

  let body;
  try {
    body = JSON.parse(raw);
  } catch {
    return response(res, 422, { ok: false, error: 'json-invalid' });
  }

  try {
    if (body.op === 'issue') {
      const out = await issueObservationAttempt(db, body, { identity });
      return response(res, out.ok ? 200 : 422, { actor: identity.actor, ...out });
    }
    if (body.op === 'revoke') {
      const out = await revokeObservationAttempt(db, body, { identity });
      return response(res, out.ok ? 200 : 404, { actor: identity.actor, ...out });
    }
    if (body.op === 'record') {
      const out = await recordObservation(db, body, { identity });
      const status = out.ok ? 200 :
        out.reason === 'attempt-not-found' ? 404 :
        out.reason === 'attempt-revoked' || out.reason === 'attempt-expired' ? 409 : 422;
      return response(res, status, { actor: identity.actor, ...out });
    }
    if (body.op === 'read') {
      const record = await readObservation(db, body);
      return response(res, record ? 200 : 404, { ok: Boolean(record), record });
    }
    return response(res, 422, { ok: false, error: 'op-invalid' });
  } catch (error) {
    const message = String(error?.message || 'observation-error').slice(0, 120);
    return response(res, /invalid|mismatch/.test(message) ? 422 : 503, { ok: false, error: message });
  }
}
