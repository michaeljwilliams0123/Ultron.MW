import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ALLOWED_HF_EVAL_DATASET,
  DEFAULT_PARITY_RECEIPT_PATH,
  buildDatasetResolveUrl,
  validateParityReceipt,
  fetchParityReceipt,
} from '../src/hf-eval-dataset.mjs';

const VALID_RECEIPT = {
  schema: 'ultron.parity-receipt.v1',
  observedAt: '2026-12-19T15:07:00Z',
  github: {
    repo: 'michaeljwilliams0123/Ultron.MW',
    mainSha: '7cf7a08e84396c2c172c325fb48f53fb6fc74e69',
    pr847Merged: true,
    pr843Closed: true,
  },
  source: {
    provider: 'hatchable',
    projectId: 'proj_A6GCXRSKizko',
    runtimeControlPaused: true,
    runtimeControlVersion: 10,
  },
  target: {
    provider: 'neon',
    projectId: 'calm-river-91779382',
    branchId: 'br-damp-glade-ardsqhti',
    rollbackBranchId: 'br-flat-king-arqe6nm2',
    rollbackUntouched: true,
    sequencesSynced: 23,
  },
  exactCutoverCounts: {
    brain_events: { hatchable: 10768, neon: 10768, delta: 0 },
    brain_tasks: { hatchable: 2931, neon: 2931, delta: 0 },
    brain_scheduler_slots: { hatchable: 869, neon: 869, delta: 0 },
    brain_notes: { hatchable: 167, neon: 167, delta: 0 },
    owner_vault: { hatchable: 77, neon: 77, delta: 0 },
    brain_owner_autonomy_profile: { hatchable: 1, neon: 1, delta: 0 },
    brain_runtime_control: { hatchable: 1, neon: 1, delta: 0 },
  },
  paidBudgetCents: 0,
};

test('buildDatasetResolveUrl builds allowlisted URL and rejects traversal or foreign repo', () => {
  const url = buildDatasetResolveUrl();
  assert.equal(
    url,
    `https://huggingface.co/datasets/${ALLOWED_HF_EVAL_DATASET}/resolve/main/${DEFAULT_PARITY_RECEIPT_PATH}`,
  );
  assert.throws(() => buildDatasetResolveUrl({ datasetRepo: 'other/repo' }), /not-allowlisted/);
  assert.throws(() => buildDatasetResolveUrl({ path: '../secret.json' }), /invalid-dataset-path/);
  assert.throws(() => buildDatasetResolveUrl({ revision: 'main/../dev' }), /invalid-revision/);
});

test('validateParityReceipt accepts exact 0-delta cutover receipt with deterministic digest', () => {
  const a = validateParityReceipt(VALID_RECEIPT);
  const b = validateParityReceipt(VALID_RECEIPT);
  assert.equal(a.verifiedZeroDelta, true);
  assert.equal(a.autoPromotion, false);
  assert.equal(a.paidBudgetCents, 0);
  assert.equal(a.tableCount, 7);
  assert.match(a.digest, /^[a-f0-9]{64}$/);
  assert.equal(a.digest, b.digest);
});

test('validateParityReceipt fails closed on deltas, spend, unpaused source, or touched rollback', () => {
  assert.throws(
    () =>
      validateParityReceipt({
        ...VALID_RECEIPT,
        exactCutoverCounts: {
          ...VALID_RECEIPT.exactCutoverCounts,
          brain_events: { hatchable: 10770, neon: 10768, delta: 0 },
        },
      }),
    /parity-delta-detected:brain_events/,
  );
  assert.throws(
    () => validateParityReceipt({ ...VALID_RECEIPT, paidBudgetCents: 1 }),
    /nonzero-paid-budget/,
  );
  assert.throws(
    () =>
      validateParityReceipt({
        ...VALID_RECEIPT,
        source: { ...VALID_RECEIPT.source, runtimeControlPaused: false },
      }),
    /source-not-paused/,
  );
  assert.throws(
    () =>
      validateParityReceipt({
        ...VALID_RECEIPT,
        target: { ...VALID_RECEIPT.target, rollbackUntouched: false },
      }),
    /rollback-not-protected/,
  );
  assert.throws(
    () =>
      validateParityReceipt({
        ...VALID_RECEIPT,
        github: { ...VALID_RECEIPT.github, mainSha: 'not-a-sha' },
      }),
    /invalid-main-sha/,
  );
});

test('fetchParityReceipt validates mocked 200 payload and rejects non-2xx responses', async () => {
  const okResult = await fetchParityReceipt({
    token: 'hf_test_token',
    fetchImpl: async (url, init) => {
      assert.equal(init.method, 'GET');
      assert.equal(init.headers.Authorization, 'Bearer hf_test_token');
      assert.ok(url.includes(ALLOWED_HF_EVAL_DATASET));
      return { ok: true, json: async () => VALID_RECEIPT };
    },
  });
  assert.equal(okResult.verifiedZeroDelta, true);

  await assert.rejects(
    () =>
      fetchParityReceipt({
        fetchImpl: async () => ({ ok: false, status: 404 }),
      }),
    /fetch-failed:404/,
  );
});
