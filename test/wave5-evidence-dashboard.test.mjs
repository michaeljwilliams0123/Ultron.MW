import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const read = (p) => readFileSync(new URL('../cloud/hatchable/public/' + p, import.meta.url), 'utf8');

test('Wave 5 monitoring.html labels historical scope, 7 reference lifecycle states, and provenance fields', () => {
  const html = read('monitoring.html');
  assert.match(html, /Historical completed branch receipt/);
  assert.match(html, /Reference execution lifecycle model/);
  for (const state of ['requested', 'admitted', 'running', 'provider-acknowledged', 'verified', 'reconcile-required', 'failed']) {
    assert.match(html, new RegExp(`id="evidence-pill-${state}"`), `missing pill for ${state}`);
  }
  assert.match(html, /id="evidence-source-sha"/);
  assert.match(html, /id="evidence-commit-sha"/);
  assert.match(html, /id="evidence-idempotency-key"/);
  assert.match(html, /id="evidence-readback-status"/);
  assert.match(html, /id="evidence-receipt-digest"/);
  assert.match(html, /id="evidence-observed-at"/);
  assert.match(html, /id="evidence-audit-id"/);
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

function createEvidenceFixture(handler) {
  const js = read('evidence-dashboard.js');
  const makeNode = () => ({ textContent: '', disabled: false, dataset: {}, listeners: {}, addEventListener(t, fn) { this.listeners[t] = fn; } });
  const ids = {
    'evidence-refresh': makeNode(),
    'evidence-status': makeNode(),
    'evidence-lifecycle-state': makeNode(),
    'evidence-source-sha': makeNode(),
    'evidence-commit-sha': makeNode(),
    'evidence-idempotency-key': makeNode(),
    'evidence-readback-status': makeNode(),
    'evidence-receipt-digest': makeNode(),
    'evidence-observed-at': makeNode(),
    'evidence-audit-id': makeNode(),
    'evidence-pill-provider-acknowledged': makeNode(),
    'evidence-pill-verified': makeNode(),
  };
  runInNewContext(js, { document: { getElementById: (id) => ids[id] || null }, fetch: handler });
  return ids;
}

test('Wave 5 distinguishes commit vs source SHA, never substitutes mainSha, and clears stale fields on 401/503/malformed 200/null', async () => {
  let mode = 'verified_missing_source';
  const ids = createEvidenceFixture(async (path) => {
    assert.equal(path, '/api/brain/github-branch-canary');
    if (mode === 'verified_missing_source') {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          ok: true,
          receipt: {
            state: 'completed',
            providerReadbackStatus: 'matched',
            commitSha: 'c'.repeat(40),
            idempotencyKey: 'ultron-task-hb-1234',
            grantId: 'grant-99',
            receiptDigest: 'd'.repeat(64),
            auditId: 42,
            updatedAt: '2026-12-03T12:00:00Z',
          },
        }),
      };
    }
    if (mode === '503') return { ok: false, status: 503, json: async () => ({ error: 'unavailable' }) };
    if (mode === '401') return { ok: false, status: 401, json: async () => ({ error: 'login_required' }) };
    if (mode === 'malformed_json') return { ok: true, status: 200, json: async () => { throw new SyntaxError('bad json'); } };
    if (mode === 'malformed_ok') return { ok: true, status: 200, json: async () => ({ ok: false }) };
    if (mode === 'null_receipt') return { ok: true, status: 200, json: async () => ({ ok: true, receipt: null }) };
    throw new Error('unexpected mode');
  });

  // 1. Verified receipt with missing sourceSha -> never substitutes mainSha
  await ids['evidence-refresh'].listeners.click();
  await new Promise((r) => setImmediate(r));
  assert.equal(ids['evidence-lifecycle-state'].textContent, 'verified');
  assert.equal(ids['evidence-pill-verified'].dataset.active, 'true');
  assert.equal(ids['evidence-source-sha'].textContent, 'Not recorded');
  assert.equal(ids['evidence-commit-sha'].textContent, 'c'.repeat(40));
  assert.equal(ids['evidence-idempotency-key'].textContent, 'ultron-task-hb-1234');
  assert.equal(ids['evidence-receipt-digest'].textContent, 'd'.repeat(64));
  assert.equal(ids['evidence-audit-id'].textContent, '42');
  assert.equal(ids['evidence-observed-at'].textContent, '2026-12-03T12:00:00Z');

  // 2. 503 after success -> clears all stale fields and pills
  mode = '503';
  await ids['evidence-refresh'].listeners.click();
  await new Promise((r) => setImmediate(r));
  assert.equal(ids['evidence-lifecycle-state'].textContent, 'Unavailable (HTTP 503)');
  assert.equal(ids['evidence-pill-verified'].dataset.active, 'false');
  assert.equal(ids['evidence-commit-sha'].textContent, 'Not recorded');
  assert.equal(ids['evidence-idempotency-key'].textContent, 'Not recorded');
  assert.equal(ids['evidence-readback-status'].textContent, 'Not verified');
  assert.equal(ids['evidence-receipt-digest'].textContent, 'Not recorded');
  assert.equal(ids['evidence-observed-at'].textContent, 'Not recorded');
  assert.equal(ids['evidence-audit-id'].textContent, 'Not recorded');

  // 3. Malformed JSON 200 -> Unavailable, not absent
  mode = 'malformed_json';
  await ids['evidence-refresh'].listeners.click();
  await new Promise((r) => setImmediate(r));
  assert.equal(ids['evidence-lifecycle-state'].textContent, 'Unavailable (malformed response)');

  // 4. 200 { ok: false } -> Unavailable, not absent
  mode = 'malformed_ok';
  await ids['evidence-refresh'].listeners.click();
  await new Promise((r) => setImmediate(r));
  assert.equal(ids['evidence-lifecycle-state'].textContent, 'Unavailable (HTTP 200)');

  // 5. 200 { ok: true, receipt: null } -> Absent
  mode = 'null_receipt';
  await ids['evidence-refresh'].listeners.click();
  await new Promise((r) => setImmediate(r));
  assert.equal(ids['evidence-lifecycle-state'].textContent, 'No historical completed receipt recorded');

  // 6. 401 -> Owner sign-in required
  mode = '401';
  await ids['evidence-refresh'].listeners.click();
  await new Promise((r) => setImmediate(r));
  assert.equal(ids['evidence-lifecycle-state'].textContent, 'Owner sign-in required');
});

test('historical receipt inspector rejects malformed envelopes and never substitutes a grant for evidence', async () => {
  const valid = {state:'completed', commitSha:'c'.repeat(40), idempotencyKey:'ultron-task-hb-1234', grantId:'grant-99', receiptDigest:'d'.repeat(64), auditId:42, providerReadbackStatus:'matched', updatedAt:'2026-12-03T12:00:00Z'};
  let payload={ok:true,receipt:valid};
  const ids=createEvidenceFixture(async()=>({ok:true,status:200,json:async()=>payload}));
  const inspect=async()=>{ids['evidence-refresh'].listeners.click();await new Promise(r=>setImmediate(r));};
  await inspect();
  assert.equal(ids['evidence-lifecycle-state'].textContent,'verified');
  assert.equal(ids['evidence-receipt-digest'].textContent,'d'.repeat(64));
  for(const malformed of [{ok:true},{ok:true,receipt:[]},{ok:true,receipt:{}},{ok:true,receipt:'bad'},{ok:true,receipt:{...valid,state:'running'}},{ok:true,receipt:{...valid,receiptDigest:null,auditId:null}}]){
    payload=malformed;
    await inspect();
    assert.match(ids['evidence-lifecycle-state'].textContent,/^Unavailable/);
    assert.equal(ids['evidence-pill-verified'].dataset.active,'false');
    assert.equal(ids['evidence-receipt-digest'].textContent,'Not recorded');
  }
  payload={ok:true,receipt:{...valid,providerReadbackStatus:'unverified',receiptDigest:null,auditId:null}};
  await inspect();
  assert.equal(ids['evidence-lifecycle-state'].textContent,'provider-acknowledged');
  assert.equal(ids['evidence-receipt-digest'].textContent,'Not recorded');
});
