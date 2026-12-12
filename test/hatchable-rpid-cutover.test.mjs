import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { webcrypto } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const webCrypto = globalThis.crypto ?? webcrypto;

function readPublic(name) {
  return fs.readFileSync(path.join(root, 'cloud/hatchable/public', name), 'utf8');
}

function makeElements(ids) {
  const map = new Map();
  for (const id of ids) {
    const listeners = new Map();
    map.set(id, {
      id,
      value: '',
      textContent: '',
      disabled: false,
      hidden: false,
      style: {},
      options: [],
      append(node) { this.options.push(node); },
      replaceChildren() { this.options = []; },
      addEventListener(type, fn) { listeners.set(type, fn); },
      async trigger(type) {
        const fn = listeners.get(type);
        if (fn) return await fn();
      },
    });
  }
  return map;
}

test('admin-sandbox-owner.js uses runtime location.hostname instead of hardcoded hatchable RP ID', async () => {
  const source = readPublic('admin-sandbox-owner.js');
  assert.equal(
    source.includes("'ultron-mw-cloud.hatchable.site'"),
    false,
    'admin-sandbox-owner.js must not hardcode ultron-mw-cloud.hatchable.site',
  );

  const elements = makeElements([
    'plan', 'envelope', 'credential', 'load', 'prepare', 'authorize', 'reconcile', 'status', 'details',
  ]);
  const credentialId = 'CredId_0123456789abcdef';
  const plan = {
    schema: 'ultron.admin.plan.v1',
    owner: 'michaeljwilliams0123',
    repository: 'michaeljwilliams0123/Ultron.MW-Admin-Sandbox',
    operation: 'repository.settings.update',
    params: { setting: 'delete_branch_on_merge', value: true },
    expected: { value: false },
    idempotencyKey: 'admin:cutover-rpid-test-1',
    expiresAt: new Date(Date.now() + 120000).toISOString(),
    maxCostCents: 0,
  };
  const planDigest = Array.from(
    new Uint8Array(await webCrypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(plan)))),
    (b) => b.toString(16).padStart(2, '0'),
  ).join('');
  const envelope = {
    payload: JSON.stringify({
      grantId: 'grant_rpid_01',
      resource: `ultron:github:${plan.repository}:sha256:${planDigest}`,
    }),
    signature: 'A'.repeat(86),
  };
  elements.get('plan').value = JSON.stringify(plan);
  elements.get('envelope').value = JSON.stringify(envelope);
  elements.get('credential').value = credentialId;

  const preparedChallenges = [];
  const context = {
    document: {
      getElementById(id) { return elements.get(id) || null; },
      createElement() { return {}; },
    },
    location: { hostname: 'ultron-mw.workers.dev' },
    navigator: { credentials: { get: async () => null } },
    confirm: () => true,
    crypto: webCrypto,
    TextEncoder,
    Uint8Array,
    JSON,
    Date,
    Math,
    Error,
    Array,
    Object,
    String,
    Number,
    Boolean,
    btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
    atob: (s) => Buffer.from(s, 'base64').toString('binary'),
    fetch: async (url, opts) => {
      const body = JSON.parse(opts.body);
      preparedChallenges.push({ url, body });
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            ok: true,
            status: 'prepared',
            grantId: 'grant_rpid_01',
            credentialId,
            rpId: 'ultron-mw.workers.dev',
            planDigest,
            userVerification: 'required',
            providerWrites: 0,
            challengeId: 'admin-stepup-00000000-0000-4000-8000-000000000001',
            challenge: 'B'.repeat(43),
            expiresAt: new Date(Date.now() + 90000).toISOString(),
          };
        },
      };
    },
  };
  vm.runInNewContext(source, context);
  await elements.get('prepare').trigger('click');
  assert.equal(preparedChallenges.length, 1);
  assert.match(elements.get('status').textContent, /Exact plan prepared/);
});

test('github-pr-comment-canary.js validates challenge rpId against runtime location.hostname', () => {
  const source = readPublic('github-pr-comment-canary.js');
  assert.equal(
    source.includes("'ultron-mw-cloud.hatchable.site'"),
    false,
    'github-pr-comment-canary.js must not hardcode ultron-mw-cloud.hatchable.site',
  );
  assert.match(source, /value\.rpId!==location\.hostname/);
});
