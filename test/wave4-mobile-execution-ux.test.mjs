import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const read = (p) => readFileSync(new URL('../cloud/hatchable/public/' + p, import.meta.url), 'utf8');

test('Wave 4 owner-mobile.html renders 5-step mobile execution UX with canonical tokens and truthful defaults', () => {
  const html = read('owner-mobile.html');
  assert.match(html, /ULTRON \/ APPROVALS/);
  assert.match(html, /Mobile execution/);
  assert.match(html, /Proposed interface · No live execution/);
  assert.match(html, /Step 1 of 5/);
  assert.match(html, /Owner release receipt/);
  assert.match(html, /Mobile feature flag.*Not checked/);
  assert.match(html, /Council acceptance.*Not checked/);
  assert.match(html, /Preview next step/);
  assert.match(html, /src="\.\/mobile-execution\.js"/);
  assert.match(html, /href="\/workspace-shell\.css"/);
  assert.doesNotMatch(html, /#091525|#11243c/);
});

test('Wave 4 mobile-execution.js is strictly read-only with no POST or credential creation', () => {
  const js = read('mobile-execution.js');
  assert.doesNotMatch(js, /method:\s*['"]POST['"]|localStorage|sessionStorage|document\.cookie|navigator\.credentials\.create/);
  assert.doesNotMatch(js, /ULTRON_GITHUB_APP_PRIVATE_KEY|owner-private\.jwk/);
});

function createStepperFixture({ proofStatus = 200, proofBody = {}, autoStatus = 200, autoBody = {}, throwError = false } = {}) {
  const js = read('mobile-execution.js');
  const state = { proofStatus, proofBody, autoStatus, autoBody, throwError };
  const makeNode = (dataset = {}) => ({
    textContent: '',
    hidden: false,
    disabled: false,
    dataset: { ...dataset },
    attrs: {},
    listeners: {},
    setAttribute(k, v) { this.attrs[k] = v; },
    removeAttribute(k) { delete this.attrs[k]; },
    addEventListener(type, fn) { this.listeners[type] = fn; },
  });

  const ids = {
    'mobile-step-indicator': makeNode(),
    'mobile-step-prev': makeNode(),
    'mobile-step-next': makeNode(),
    'mobile-check-readiness': makeNode(),
    'mobile-readiness-note': makeNode(),
    'readiness-release-receipt': makeNode(),
    'readiness-mobile-flag': makeNode(),
    'readiness-council': makeNode(),
    'readiness-autonomy': makeNode(),
  };

  const stepBtns = [1, 2, 3, 4, 5].map((n) => makeNode({ stepBtn: String(n) }));
  const stepPanels = [1, 2, 3, 4, 5].map((n) => makeNode({ stepPanel: String(n) }));
  const calls = [];

  const fetch = async (path, opts = {}) => {
    calls.push({ path, method: opts.method || 'GET' });
    if (state.throwError) throw new Error('network_failure');
    if (path === '/api/brain/release-proof') {
      return { ok: state.proofStatus >= 200 && state.proofStatus < 300, status: state.proofStatus, json: async () => state.proofBody };
    }
    if (path === '/api/brain/autonomy') {
      return { ok: state.autoStatus >= 200 && state.autoStatus < 300, status: state.autoStatus, json: async () => state.autoBody };
    }
    throw new Error('Unexpected fetch: ' + path);
  };

  runInNewContext(js, {
    document: {
      getElementById: (id) => ids[id] || null,
      querySelectorAll: (sel) => (sel === '[data-step-btn]' ? stepBtns : sel === '[data-step-panel]' ? stepPanels : []),
    },
    fetch,
  });

  return { ids, stepBtns, stepPanels, calls, state };
}

test('Wave 4 stepper advances and rewinds across all 5 steps', () => {
  const f = createStepperFixture();
  assert.equal(f.ids['mobile-step-indicator'].textContent, 'Step 1 of 5');
  assert.equal(f.ids['mobile-step-prev'].disabled, true);
  assert.equal(f.ids['mobile-step-next'].disabled, false);

  f.ids['mobile-step-next'].listeners.click();
  assert.equal(f.ids['mobile-step-indicator'].textContent, 'Step 2 of 5');
  assert.equal(f.stepBtns[1].attrs['aria-current'], 'step');
  assert.equal(f.stepPanels[0].hidden, true);
  assert.equal(f.stepPanels[1].hidden, false);

  f.stepBtns[4].listeners.click();
  assert.equal(f.ids['mobile-step-indicator'].textContent, 'Step 5 of 5');
  assert.equal(f.ids['mobile-step-next'].disabled, true);
  assert.equal(f.ids['mobile-step-prev'].disabled, false);
});

test('Wave 4 readiness check reports Not checked when GET omits mobile flag', async () => {
  const f = createStepperFixture({
    proofStatus: 200,
    proofBody: { schema: 'ultron.release-proof.v1', deployment: { verified: true }, council: { verified: false } },
    autoStatus: 200,
    autoBody: { ok: true, profile: { paused: false, maxPaidCents: 0, version: 7 } },
  });

  f.ids['mobile-check-readiness'].listeners.click();
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(f.calls.map((c) => c.method), ['GET', 'GET']);
  assert.equal(f.ids['readiness-release-receipt'].textContent, 'Verified');
  assert.equal(f.ids['readiness-mobile-flag'].textContent, 'Not checked (not reported by GET)');
  assert.equal(f.ids['readiness-mobile-flag'].dataset.state, 'unknown');
  assert.equal(f.ids['readiness-council'].textContent, 'Outstanding');
  assert.equal(f.ids['readiness-autonomy'].textContent, 'Valid · v7 ($0 cap)');
});

test('Wave 4 readiness check reports Enabled or Disabled when explicitly supplied by GET', async () => {
  const f = createStepperFixture({
    proofStatus: 200,
    proofBody: { schema: 'ultron.release-proof.v1', deployment: { verified: true }, council: { verified: true }, mobileFeatureFlag: 'enabled' },
    autoStatus: 200,
    autoBody: { ok: true, profile: { paused: false, maxPaidCents: 0, version: 8 } },
  });

  f.ids['mobile-check-readiness'].listeners.click();
  await new Promise((r) => setImmediate(r));
  assert.equal(f.ids['readiness-mobile-flag'].textContent, 'Enabled');
  assert.equal(f.ids['readiness-mobile-flag'].dataset.state, 'verified');

  f.state.proofBody = { schema: 'ultron.release-proof.v1', deployment: { verified: true }, council: { verified: true } };
  f.state.autoBody = { ok: true, mobileBranchPasskeyEnabled: false, profile: { paused: false, maxPaidCents: 0, version: 8 } };
  f.ids['mobile-check-readiness'].listeners.click();
  await new Promise((r) => setImmediate(r));
  assert.equal(f.ids['readiness-mobile-flag'].textContent, 'Disabled');
  assert.equal(f.ids['readiness-mobile-flag'].dataset.state, 'disabled');
});

test('Wave 4 failed refresh after success clears all stale statuses including Council and 401', async () => {
  const f = createStepperFixture({
    proofStatus: 200,
    proofBody: { schema: 'ultron.release-proof.v1', deployment: { verified: true }, council: { verified: true }, mobileFeatureFlag: 'disabled' },
    autoStatus: 200,
    autoBody: { ok: true, profile: { paused: false, maxPaidCents: 0, version: 9 } },
  });

  f.ids['mobile-check-readiness'].listeners.click();
  await new Promise((r) => setImmediate(r));
  assert.equal(f.ids['readiness-council'].textContent, 'Verified');

  f.state.proofStatus = 503;
  f.ids['mobile-check-readiness'].listeners.click();
  await new Promise((r) => setImmediate(r));
  for (const id of ['readiness-release-receipt', 'readiness-mobile-flag', 'readiness-council', 'readiness-autonomy']) {
    assert.equal(f.ids[id].textContent, 'Unavailable');
    assert.equal(f.ids[id].dataset.state, 'unavailable');
  }

  f.state.proofStatus = 401;
  f.state.autoStatus = 401;
  f.ids['mobile-check-readiness'].listeners.click();
  await new Promise((r) => setImmediate(r));
  for (const id of ['readiness-release-receipt', 'readiness-mobile-flag', 'readiness-council', 'readiness-autonomy']) {
    assert.equal(f.ids[id].textContent, 'Sign-in required');
    assert.equal(f.ids[id].dataset.state, 'unavailable');
  }
});

test('invalid HTTP 200 readiness payloads clear previously rendered evidence', async () => {
  const proof = {
    schema: 'ultron.release-proof.v1',
    deployment: { verified: true },
    council: { verified: false },
  };
  const autonomy = { ok: true, profile: { paused: false, maxPaidCents: 0, version: 9 } };
  const f = createStepperFixture();
  const refresh = async () => {
    f.ids['mobile-check-readiness'].listeners.click();
    await new Promise((r) => setImmediate(r));
  };
  for (const [proofBody, autoBody] of [
    [null, autonomy],
    [{ ...proof, ok: false }, autonomy],
    [{ ...proof, council: {} }, autonomy],
    [proof, { ...autonomy, ok: false }],
    [proof, { ok: true, profile: [] }],
    [proof, { ok: true, profile: { ...autonomy.profile, version: '9' } }],
  ]) {
    Object.assign(f.state, { proofBody: proof, autoBody: autonomy });
    await refresh();
    assert.equal(f.ids['readiness-release-receipt'].textContent, 'Verified');
    assert.equal(f.ids['readiness-council'].textContent, 'Outstanding');
    assert.equal(f.ids['readiness-autonomy'].textContent, 'Valid · v9 ($0 cap)');

    Object.assign(f.state, { proofBody, autoBody });
    await refresh();
    for (const id of ['readiness-release-receipt', 'readiness-mobile-flag', 'readiness-council', 'readiness-autonomy']) {
      assert.equal(f.ids[id].textContent, 'Unavailable');
      assert.equal(f.ids[id].dataset.state, 'unavailable');
    }
    assert.doesNotMatch(f.ids['mobile-readiness-note'].textContent, /Readiness checked/);
    assert.equal(f.ids['mobile-check-readiness'].disabled, false);
  }
});
