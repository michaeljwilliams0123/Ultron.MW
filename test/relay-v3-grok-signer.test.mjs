import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, createHash, createPublicKey, verify } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import worker from '../cloudflare/agent-relay/worker-v3.mjs';
import { signGrokRelayV3, validateGrokPublicJwk } from '../scripts/relay-v3-grok-signer.mjs';
import { verifyLocalGrokKeyPair } from '../scripts/verify-local-grok-signer.mjs';

const grok = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const chatgpt = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const gemini = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const registry = {
  ChatGPT: chatgpt.publicKey.export({ format: 'jwk' }),
  Gemini: gemini.publicKey.export({ format: 'jwk' }),
  Grok: grok.publicKey.export({ format: 'jwk' }),
};
const path = '/__ultron/webhooks/events?recipient=Grok';

function localEnv(t, keys = registry) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(readFileSync(new URL('../cloudflare/agent-relay/schema-v3.sql', import.meta.url), 'utf8'));
  return {
    AGENT_PUBLIC_KEYS: JSON.stringify(keys),
    RELAY_DB: {
      prepare(sql) {
        const statement = db.prepare(sql);
        return {
          bind(...args) {
            return {
              async run() { return { meta: { changes: Number(statement.run(...args).changes) } }; },
              async first() { return statement.get(...args) ?? null; },
              async all() { return { results: statement.all(...args) }; },
            };
          },
        };
      },
    },
  };
}
function grokRequest(overrides = {}) {
  const timestamp = Date.now();
  const headers = signGrokRelayV3({
    privateKey: grok.privateKey, method: 'GET',
    pathWithQuery: path, timestamp, ...overrides,
  });
  return new Request('https://relay.example' + path, { method: 'GET', headers });
}

test('signer creates exactly protocol-v3 P1363 headers, verified by registered Grok public key', () => {
  const nonce = 'grok-fixture-nonce-123456';
  const timestamp = Date.now();
  const h = signGrokRelayV3({
    privateKey: grok.privateKey, method: 'GET', pathWithQuery: path,
    timestamp, nonce,
  });
  assert.deepEqual(Object.keys(h).sort(), [
    'x-ultron-agent', 'x-ultron-nonce', 'x-ultron-signature', 'x-ultron-timestamp',
  ]);
  assert.equal(h['x-ultron-agent'], 'Grok');
  assert.match(h['x-ultron-signature'], /^[A-Za-z0-9_-]{85}[AQgw]$/);
  const digest = createHash('sha256').update('').digest('hex');
  const canonical = ['ULTRON-WEBHOOK-v3', 'GET', path, 'Grok',
    String(timestamp), nonce, digest].join('\n');
  assert.equal(verify('sha256', Buffer.from(canonical),
    { key: grok.publicKey, dsaEncoding: 'ieee-p1363' },
    Buffer.from(h['x-ultron-signature'], 'base64url')), true);
});

test('real v3 Worker accepts Grok signer then blocks nonce replay', async t => {
  const env = localEnv(t);
  const req = grokRequest({ nonce: 'grok-test-replay-123456' });
  assert.equal((await worker.fetch(req.clone(), env)).status, 200);
  assert.equal((await worker.fetch(req.clone(), env)).status, 409);
});

test('real v3 Worker rejects impersonation and wrong Grok enrollment', async t => {
  const env = localEnv(t);
  const req = grokRequest();
  const forged = new Request(req, { headers: { ...Object.fromEntries(req.headers),
    'x-ultron-agent': 'Gemini' } });
  assert.equal((await worker.fetch(forged, env)).status, 401);
  const other = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const envOther = localEnv(t, { ...registry, Grok: other.publicKey.export({ format: 'jwk' }) });
  assert.equal((await worker.fetch(grokRequest(), envOther)).status, 401);
});

test('Grok enrollment rejects public-key private data, wrong curve and bad coordinates', () => {
  const pub = grok.publicKey.export({ format: 'jwk' });
  assert.deepEqual(Object.keys(validateGrokPublicJwk(pub)).sort(), ['crv','kty','x','y']);
  for (const bad of [{ ...pub, d: 'private' }, { ...pub, crv: 'P-384' },
    { ...pub, x: 'x' }, { ...pub, y: 'A'.repeat(43) }]) {
    assert.throws(() => validateGrokPublicJwk(bad), /invalid-grok-public-jwk|invalid/);
  }
});

test('Grok signer rejects RSA keys, cross-agent routes and invalid bodies', () => {
  const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
  const args = { privateKey: grok.privateKey, method: 'GET', pathWithQuery: path };
  assert.throws(() => signGrokRelayV3({ ...args, privateKey: rsa }), /p256/);
  assert.throws(() => signGrokRelayV3({ ...args, pathWithQuery: 'https://wrong.invalid/events' }), /path/);
  assert.throws(() => signGrokRelayV3({ ...args, pathWithQuery: '/__ultron/webhooks/admin' }), /route/);
  assert.throws(() => signGrokRelayV3({ ...args, body: '{}' }), /body/);
  assert.throws(() => signGrokRelayV3({ ...args, timestamp: 1 }), /signing-input/);
  assert.throws(() => signGrokRelayV3({ ...args, nonce: 'short' }), /signing-input/);
  assert.throws(() => signGrokRelayV3({ ...args, method: 'POST' }), /route/);
  assert.throws(() => signGrokRelayV3({ ...args, method: 'GET', pathWithQuery: '/__ultron/webhooks/events#fragment' }), /path/);
});

test('local-file verifier reads matching private and public P-256 keys without outputting secrets', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'grok-p256-fixture-'));
  try {
    const privatePath = join(tmp, 'grok-private.pem');
    const publicPath = join(tmp, 'grok-public.jwk.json');
    writeFileSync(privatePath, grok.privateKey.export({ type: 'pkcs8', format: 'pem' }));
    writeFileSync(publicPath, JSON.stringify(grok.publicKey.export({ format: 'jwk' })));
    assert.deepEqual(verifyLocalGrokKeyPair(privatePath, publicPath), {
      algorithm: 'EC', curve: 'P-256', localSignerVerified: true,
    });
    writeFileSync(publicPath, JSON.stringify(chatgpt.publicKey.export({ format: 'jwk' })));
    assert.equal(verifyLocalGrokKeyPair(privatePath, publicPath).localSignerVerified, false);
  } finally { rmSync(tmp, { recursive: true, force: true }); }
});

test('Grok signed POST commits a v3 notification with independent D1 readback', async t => {
  const env = localEnv(t);
  const raw = JSON.stringify({
    message_id: 'grok-local-integration-canary',
    recipient: 'Gemini',
    event_type: 'canary',
  });
  const pathWithQuery = '/__ultron/webhooks/relay';
  const headers = signGrokRelayV3({
    privateKey: grok.privateKey, method: 'POST', pathWithQuery,
    body: raw, nonce: 'grok-post-canary-1234567890',
  });
  const request = () => new Request('https://relay.example' + pathWithQuery, {
    method: 'POST', headers, body: raw,
  });
  const first = await worker.fetch(request(), env);
  assert.equal(first.status, 201);
  assert.equal((await first.json()).status, 'RECEIVED');
  const saved = await env.RELAY_DB.prepare(
    'SELECT sender, recipient, event_type, status FROM agent_relay_v3_events WHERE message_id=?',
  ).bind('grok-local-integration-canary').first();
  assert.deepEqual({ ...saved }, {
    sender: 'Grok', recipient: 'Gemini', event_type: 'canary', status: 'RECEIVED',
  });
  assert.equal((await worker.fetch(request(), env)).status, 409);
  const tampered = new Request('https://relay.example' + pathWithQuery, {
    method: 'POST', headers: { ...headers, 'x-ultron-nonce': 'grok-tamper-nonce-123456' },
    body: raw,
  });
  assert.equal((await worker.fetch(tampered, env)).status, 401);
});
