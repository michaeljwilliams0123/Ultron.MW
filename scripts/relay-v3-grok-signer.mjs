// ULTRON-WEBHOOK-v3 Grok signing adapter.
// Only the authorized local signer may load the P-256 private key. Never put it
// in Wrangler, GitHub, a message body, or an xAI API-key field.
import { createHash, createPublicKey, randomBytes, sign } from 'node:crypto';

const ROUTES = new Map([
  ['/__ultron/webhooks/relay', 'POST'],
  ['/__ultron/webhooks/events', 'GET'],
  ['/__ultron/webhooks/claim', 'POST'],
  ['/__ultron/webhooks/ack', 'POST'],
]);
const ENCODER = new TextEncoder();
const NONCE = /^[A-Za-z0-9_-]{16,128}$/;
const SIGNATURE = /^[A-Za-z0-9_-]{85}[AQgw]$/;
const COORD = /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/;

export function validateGrokPublicJwk(jwk) {
  if (!jwk || typeof jwk !== 'object' || Array.isArray(jwk) ||
      jwk.kty !== 'EC' || jwk.crv !== 'P-256' || Object.hasOwn(jwk, 'd') ||
      !COORD.test(jwk.x ?? '') || !COORD.test(jwk.y ?? ''))
    throw new Error('invalid-grok-public-jwk');
  const canonical = { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y };
  try { createPublicKey({ key: canonical, format: 'jwk' }); }
  catch { throw new Error('invalid-grok-public-jwk-point'); }
  return Object.freeze(canonical);
}

export function signGrokRelayV3({ privateKey, method, pathWithQuery, body = '', timestamp = Date.now(), nonce = randomBytes(24).toString('base64url') }) {
  if (!privateKey || privateKey.type !== 'private' ||
      privateKey.asymmetricKeyType !== 'ec' ||
      privateKey.asymmetricKeyDetails?.namedCurve !== 'prime256v1')
    throw new Error('grok-p256-private-key-required');
  if (typeof pathWithQuery !== 'string' || !pathWithQuery.startsWith('/') ||
      pathWithQuery.includes('#') || pathWithQuery.includes('\\') ||
      pathWithQuery.includes('://'))
    throw new Error('invalid-relay-path');
  const parsed = new URL(pathWithQuery, 'https://relay.invalid');
  if (parsed.pathname + parsed.search !== pathWithQuery ||
      ROUTES.get(parsed.pathname) !== method)
    throw new Error('unsupported-relay-route');
  if (typeof body !== 'string' || ENCODER.encode(body).byteLength > 4096 ||
      (method === 'GET' && body !== ''))
    throw new Error('invalid-relay-body');
  if (!Number.isSafeInteger(timestamp) || !/^\d{13}$/.test(String(timestamp)) ||
      !NONCE.test(nonce))
    throw new Error('invalid-relay-signing-input');
  const sha = createHash('sha256').update(ENCODER.encode(body)).digest('hex');
  const canonical = ['ULTRON-WEBHOOK-v3', method, pathWithQuery, 'Grok',
    String(timestamp), nonce, sha].join('\n');
  const signature = sign('sha256', Buffer.from(canonical, 'utf8'), {
    key: privateKey, dsaEncoding: 'ieee-p1363',
  }).toString('base64url');
  if (!SIGNATURE.test(signature)) throw new Error('invalid-signer-output');
  // The caller must send the identical method, path, and raw UTF-8 body.
  // Never log the signature or use this adapter to bypass owner grants.
  return {
    'x-ultron-agent': 'Grok',
    'x-ultron-timestamp': String(timestamp),
    'x-ultron-nonce': nonce,
    'x-ultron-signature': signature,
  };
}
