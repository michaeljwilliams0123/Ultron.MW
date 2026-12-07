import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const read = (p) => readFileSync(new URL('../cloud/hatchable/public/' + p, import.meta.url), 'utf8');

test('Wave 5 monitoring.html renders 7 truthful execution lifecycle states and provenance fields', () => {
  const html = read('monitoring.html');
  for (const state of ['requested', 'admitted', 'running', 'provider-acknowledged', 'verified', 'reconcile-required', 'failed']) {
    assert.match(html, new RegExp(`id="evidence-pill-${state}"`), `missing pill for ${state}`);
  }
  assert.match(html, /id="evidence-source-sha"/);
  assert.match(html, /id="evidence-idempotency-key"/);
  assert.match(html, /id="evidence-readback-status"/);
  assert.match(html, /src="\/evidence-dashboard\.js"/);
});

test('Wave 5 evidence-dashboard.js never mutates and never promotes unverified receipts to verified', () => {
  const js = read('evidence-dashboard.js');
  assert.doesNotMatch(js, /method:\s*['"]POST['"]|innerHTML/);

  const ctx = { document: { getElementById: () => null }, fetch: async () => ({}) };
  runInNewContext(js, ctx);
  const classify = ctx.__ultronClassifyEvidenceState;

  assert.equal(classify({ state: 'completed', providerReadbackStatus: 'matched' }), 'verified');
  assert.equal(classify({ state: 'completed', providerReadbackStatus: 'pending' }), 'provider-acknowledged');
  assert.equal(classify({ state: 'completed' }), 'provider-acknowledged');
  assert.equal(classify({ state: 'reconcile_required' }), 'reconcile-required');
  assert.equal(classify({ state: 'reserved' }), 'admitted');
  assert.equal(classify({ state: 'in_flight' }), 'running');
  assert.equal(classify({ state: 'failed' }), 'failed');
  assert.equal(classify({}), 'requested');
});

test('Wave 5 evidence inspector populates provenance and fails closed on 401', async () => {
  const js = read('evidence-dashboard.js');
  const makeNode = () => ({ textContent: '', disabled: false, dataset: {}, listeners: {}, addEventListener(t, fn) { this.listeners[t] = fn; } });
  const ids = {
    'evidence-refresh': makeNode(),
    'evidence-status': makeNode(),
    'evidence-lifecycle-state': makeNode(),
    'evidence-source-sha': makeNode(),
    'evidence-idempotency-key': makeNode(),
    'evidence-readback-status': makeNode(),
    'evidence-pill-provider-acknowledged': makeNode(),
    'evidence-pill-verified': makeNode(),
  };

  let auth = true;
  const fetch = async (path) => {
    if (!auth) return { ok: false, status: 401, json: async () => ({ error: 'login_required' }) };
    if (path === '/api/brain/github-branch-canary') {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          ok: true,
          receipt: {
            state: 'completed',
            providerReadbackStatus: 'unverified',
            commitSha: 'a'.repeat(40),
            idempotencyKey: 'ultron-task-hb-1234',
          },
        }),
      };
    }
    if (path === '/api/brain/connectivity') {
      return { ok: true, status: 200, json: async () => ({ ok: true, github: { mainSha: 'b'.repeat(40) } }) };
    }
    throw new Error('unexpected ' + path);
  };

  runInNewContext(js, { document: { getElementById: (id) => ids[id] || null }, fetch });

  ids['evidence-refresh'].listeners.click();
  await new Promise((r) => setImmediate(r));
  assert.equal(ids['evidence-lifecycle-state'].textContent, 'provider-acknowledged');
  assert.equal(ids['evidence-pill-provider-acknowledged'].dataset.active, 'true');
  assert.equal(ids['evidence-pill-verified'].dataset.active, 'false');
  assert.equal(ids['evidence-source-sha'].textContent, 'a'.repeat(40));
  assert.equal(ids['evidence-idempotency-key'].textContent, 'ultron-task-hb-1234');

  auth = false;
  ids['evidence-refresh'].listeners.click();
  await new Promise((r) => setImmediate(r));
  assert.equal(ids['evidence-lifecycle-state'].textContent, 'Owner sign-in required');
});
