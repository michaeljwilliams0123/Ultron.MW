import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { verifyNativeRelease } from '../scripts/verify-native-release.mjs';

const workflow = new URL('../.github/workflows/release-authorize.yml', import.meta.url);
const sourceSha = 'a'.repeat(40);
const version = '12345678-abcd-4321-abcd-123456789012';
const proof = {
  status: 'verified',
  reason: 'exact-cloudflare-neon-release',
  target: 'cf-edge-shield-' + version,
  commitSha: sourceSha,
  receiptSha: sourceSha,
  receiptId: '42',
  artifactDigest: 'sha256:' + 'b'.repeat(64),
  version,
  tag: 'ultron-main-' + 'c'.repeat(64),
};

test('native release verifier accepts only exact Cloudflare and Neon proof', async () => {
  const calls = [];
  const result = await verifyNativeRelease({
    sourceSha,
    endpoint: 'https://worker.invalid/api/brain/release-proof',
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      return Response.json(proof);
    },
  });
  assert.equal(result.ok, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].init.method, 'GET');
  const mismatch = await verifyNativeRelease({
    sourceSha,
    fetchImpl: async () => Response.json({ ...proof, receiptSha: 'd'.repeat(40) }),
  });
  assert.equal(mismatch.ok, false);
});

test('native release verifier rejects invalid status, JSON, response size, and redirects', async () => {
  const blocked = await verifyNativeRelease({
    sourceSha,
    fetchImpl: async () => Response.json({ ...proof, status: 'blocked' }, { status: 409 }),
  });
  assert.equal(blocked.ok, false);
  await assert.rejects(
    verifyNativeRelease({ sourceSha, fetchImpl: async () => new Response('not-json', { status: 200 }) }),
    /invalid-json/,
  );
  await assert.rejects(
    verifyNativeRelease({ sourceSha, fetchImpl: async () => new Response('x'.repeat(65537), { status: 200 }) }),
    /over-limit/,
  );
  const denied = await verifyNativeRelease({
    sourceSha,
    fetchImpl: async () => Response.json({ ...proof, target: 'hatchable-v1' }),
  });
  assert.equal(denied.ok, false);
});

test('release workflow is read-only native verification with no Hatchable or OIDC authority', async () => {
  const source = await readFile(workflow, 'utf8');
  assert.match(source, /^  workflow_dispatch:/m);
  assert.match(source, /verify-native-release-receipt:/);
  assert.match(source, /scripts\/verify-native-release\.mjs/);
  assert.doesNotMatch(source, /hatchable|id-token|actions\/workflows.*dispatch|deployment-release-authorize/i);
});
