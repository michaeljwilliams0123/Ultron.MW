import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { generateAppJwt, readConfiguration, SANDBOX_TARGET, verifyAdminOperatorSandbox } from './verify-admin-operator.mjs';

const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const pem = privateKey.export({ type: 'pkcs1', format: 'pem' });

assert.throws(() => readConfiguration({}), /Missing or invalid/);
assert.throws(
  () => readConfiguration({ ADMIN_OPERATOR_APP_ID: 'nope', ADMIN_OPERATOR_INSTALLATION_ID: '1', ULTRON_ADMIN_OPERATOR_PRIVATE_KEY: pem }),
  /Missing or invalid/,
);

const [header, payload, signature] = generateAppJwt('5722472', pem, 1_700_000_000).split('.');
assert.equal(JSON.parse(Buffer.from(header, 'base64url')).alg, 'RS256');
assert.deepEqual(JSON.parse(Buffer.from(payload, 'base64url')), { iat: 1_699_999_940, exp: 1_700_000_540, iss: '5722472' });
assert.ok(signature.length > 0);

const target = { appId: '5722472', installationId: '181109088', privateKey: pem };
const goodToken = {
  token: 'mock-admin-operator-token',
  expires_at: new Date(Date.now() + 300_000).toISOString(),
  permissions: { contents: 'read', administration: 'read', metadata: 'read' },
  repositories: [{ id: SANDBOX_TARGET.id }],
};
const expectedRepo = { id: SANDBOX_TARGET.id, full_name: `${SANDBOX_TARGET.owner}/${SANDBOX_TARGET.name}` };
const originalFetch = globalThis.fetch;
const ok = (data) => ({ ok: true, status: 200, json: async () => data });

async function proveWithFixture(token, repo = expectedRepo) {
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push({ url, options });
    return url.endsWith('/access_tokens') ? ok(token) : ok(repo);
  };
  try {
    return { result: await verifyAdminOperatorSandbox(target), calls };
  } finally {
    globalThis.fetch = originalFetch;
  }
}

const valid = await proveWithFixture(goodToken);
assert.deepEqual(
  JSON.parse(valid.calls[0].options.body),
  { repositories: [SANDBOX_TARGET.name], permissions: { contents: 'read', administration: 'read' } },
  'minting must be scoped to Admin Sandbox read-only permissions',
);
assert.equal(valid.calls.length, 2);
assert.equal(valid.result.repositoryId, SANDBOX_TARGET.id);
assert.equal(valid.calls[1].options.headers.Authorization, 'Bearer mock-admin-operator-token');

globalThis.fetch = async (url) =>
  url.endsWith('/access_tokens')
    ? ok({ ...goodToken, permissions: { contents: 'read', administration: 'write', metadata: 'read' } })
    : ok(expectedRepo);
try {
  await assert.rejects(verifyAdminOperatorSandbox(target), /permissions|scope/i);
} finally {
  globalThis.fetch = originalFetch;
}

let leakedReadback = false;
globalThis.fetch = async (url) => {
  if (url.endsWith('/access_tokens')) return ok({ ...goodToken, repositories: [{ id: 1424939667 }] });
  leakedReadback = true;
  return ok(expectedRepo);
};
try {
  await assert.rejects(verifyAdminOperatorSandbox(target), /repository|scope/i);
} finally {
  globalThis.fetch = originalFetch;
}
assert.equal(leakedReadback, false, 'non-sandbox repository must be refused before readback');

// Expiry must be checked before provider readback and again before success.
const start = Date.parse('2030-01-01T00:00:00Z');
let now = start;
const realNow = Date.now;
try {
  Date.now = () => now;
  for (const expires_at of ['2000-01-01T00:00:00Z', '2030-01-01T00:00:00Z', 'not-a-date', '2031', '2030-02-30T00:00:00Z', 1924992000000]) {
    let readbacks = 0;
    globalThis.fetch = async (url) => {
      if (url.endsWith('/access_tokens')) return ok({...goodToken, expires_at});
      readbacks++;
      return ok(expectedRepo);
    };
    await assert.rejects(verifyAdminOperatorSandbox(target), /expir/i);
    assert.equal(readbacks, 0, 'invalid or expired token must not reach readback');
  }
  for (const expires_at of ['2030-01-01T00:00:01Z', '2030-01-01T00:00:01.000Z']) {
    const result = await proveWithFixture({...goodToken, expires_at});
    assert.equal(result.result.expiresAt, expires_at);
  }
  globalThis.fetch = async (url) => {
    if (url.endsWith('/access_tokens')) return ok({...goodToken, expires_at: '2030-01-01T00:00:01Z'});
    now = start + 1000;
    return ok(expectedRepo);
  };
  await assert.rejects(verifyAdminOperatorSandbox(target), /expired/i);
} finally {
  Date.now = realNow;
  globalThis.fetch = originalFetch;
}

console.log('verify-admin-operator unit tests passed');
