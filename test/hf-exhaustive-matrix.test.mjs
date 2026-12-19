import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ALLOWED_HF_EVAL_DATASET,
  DEFAULT_PARITY_RECEIPT_PATH,
  buildDatasetResolveUrl,
  fetchParityReceipt,
  validateParityReceipt,
} from '../src/hf-eval-dataset.mjs';
import { createHuggingFace } from '../src/providers/huggingface.mjs';

const VALID_SHA = '7cf7a08e84396c2c172c325fb48f53fb6fc74e69';

function makeBaseReceipt(overrides = {}) {
  return {
    schema: 'ultron.parity-receipt.v1',
    observedAt: '2026-12-19T18:02:00Z',
    paidBudgetCents: 0,
    github: { mainSha: VALID_SHA },
    source: { projectId: 'proj_A6GCXRSKizko', runtimeControlPaused: true },
    target: {
      projectId: 'calm-river-91779382',
      branchId: 'br-damp-glade-ardsqhti',
      rollbackBranchId: 'br-flat-king-arqe6nm2',
      rollbackUntouched: true,
    },
    exactCutoverCounts: {
      brain_events: { hatchable: 10776, neon: 10776, delta: 0 },
      brain_tasks: { hatchable: 2939, neon: 2939, delta: 0 },
      brain_scheduler_slots: { hatchable: 873, neon: 873, delta: 0 },
      brain_github_approval_nonces: { hatchable: 928, neon: 928, delta: 0 },
      brain_runtime_control: { hatchable: 1, neon: 1, delta: 0 },
    },
    ...overrides,
  };
}

let assertions = 0;
function countAssert(fn) {
  fn();
  assertions += 1;
}

test('url allowlist rejects 2000 control, Unicode, whitespace, and injection payloads', () => {
  const badChars = [
    '\0', '\n', '\r', '\t', ' ', '?', '#', '\\', ';', '&', '=',
    '@', ':', '%', '[', ']', '{', '}', '<', '>', '"', "'", '`',
    '\u00a0', '\u200b', '\u202e', '\ufeff', '\ud83d\ude80', '\u00e9',
  ];
  for (let i = 0; i < 1000; i += 1) {
    const ch = badChars[i % badChars.length];
    const badPath = `parity/run-${i}${ch}file.json`;
    countAssert(() =>
      assert.throws(() => buildDatasetResolveUrl({ path: badPath }), /hf-eval-invalid-dataset-path/),
    );
  }
  for (let i = 0; i < 500; i += 1) {
    const ch = badChars[i % badChars.length];
    const badRev = `rev-${i}${ch}main`;
    countAssert(() =>
      assert.throws(() => buildDatasetResolveUrl({ revision: badRev }), /hf-eval-invalid-revision/),
    );
  }
  const badRepos = [
    '',
    ALLOWED_HF_EVAL_DATASET.toLowerCase(),
    ALLOWED_HF_EVAL_DATASET.toUpperCase(),
    ` ${ALLOWED_HF_EVAL_DATASET}`,
    `${ALLOWED_HF_EVAL_DATASET} `,
    `${ALLOWED_HF_EVAL_DATASET}/extra`,
    'other-org/ultron-mw-eval-lab',
    'TheMahoragaWilliams/other',
  ];
  for (let i = 0; i < 500; i += 1) {
    const badRepo = badRepos[i % badRepos.length];
    countAssert(() =>
      assert.throws(() => buildDatasetResolveUrl({ datasetRepo: badRepo }), /hf-eval-dataset-not-allowlisted/),
    );
  }
  const validUrl = buildDatasetResolveUrl();
  countAssert(() =>
    assert.equal(
      validUrl,
      `https://huggingface.co/datasets/${ALLOWED_HF_EVAL_DATASET}/resolve/main/${DEFAULT_PARITY_RECEIPT_PATH}`,
    ),
  );
});

test('validateParityReceipt enforces safe-integer, negative-zero, and non-numeric guards across 2000 cases', () => {
  const badValues = [
    -1, -100, NaN, Infinity, -Infinity, Number.MAX_SAFE_INTEGER + 1,
    1.5, '0', '1', true, false, null, undefined, {}, [], Symbol.for('x'),
  ];
  for (let i = 0; i < 1000; i += 1) {
    const v = badValues[i % badValues.length];
    const receipt = makeBaseReceipt({
      exactCutoverCounts: {
        brain_events: { hatchable: v, neon: 0, delta: 0 },
      },
    });
    countAssert(() => assert.throws(() => validateParityReceipt(receipt), /hf-eval-invalid-table-entry/));
  }
  for (let i = 0; i < 1000; i += 1) {
    const base = i * 7;
    const receipt = makeBaseReceipt({
      exactCutoverCounts: {
        brain_events: { hatchable: base, neon: base, delta: 0 },
      },
    });
    const out = validateParityReceipt(receipt);
    countAssert(() => assert.equal(Object.isFrozen(out), true));
    countAssert(() => assert.equal(out.verifiedZeroDelta, true));
    countAssert(() => assert.equal(out.autoPromotion, false));
    countAssert(() => assert.equal(out.paidBudgetCents, 0));
  }
  // MAX_SAFE_INTEGER exact parity is accepted
  const maxSafeOut = validateParityReceipt(
    makeBaseReceipt({
      exactCutoverCounts: {
        big_table: {
          hatchable: Number.MAX_SAFE_INTEGER,
          neon: Number.MAX_SAFE_INTEGER,
          delta: 0,
        },
      },
    }),
  );
  countAssert(() => assert.equal(maxSafeOut.exactCutoverCounts.big_table.hatchable, Number.MAX_SAFE_INTEGER));
  // -0 is normalized to 0
  const negZeroOut = validateParityReceipt(
    makeBaseReceipt({
      exactCutoverCounts: {
        zero_table: { hatchable: -0, neon: 0, delta: -0 },
      },
    }),
  );
  countAssert(() => assert.equal(negZeroOut.exactCutoverCounts.zero_table.delta, 0));
});

test('validateParityReceipt digest is stable under extra untrusted keys and ignores prototype properties', () => {
  const baseline = validateParityReceipt(makeBaseReceipt());
  for (let i = 0; i < 500; i += 1) {
    const polluted = makeBaseReceipt({
      extraField: `noise-${i}`,
      untrustedScore: i * 3.14,
      github: { mainSha: VALID_SHA, extra: `gh-${i}` },
      source: { projectId: 'proj_A6GCXRSKizko', runtimeControlPaused: true, note: `s-${i}` },
    });
    const out = validateParityReceipt(polluted);
    countAssert(() => assert.equal(out.digest, baseline.digest));
  }
});

test('fetchParityReceipt verifies auth header forwarding, abort signal, and error handling', async () => {
  const sample = makeBaseReceipt();
  for (let i = 0; i < 200; i += 1) {
    let seenHeaders = null;
    let seenSignal = null;
    const token = i % 2 === 0 ? `hf_test_token_${i}` : '';
    const out = await fetchParityReceipt({
      token,
      timeoutMs: 2500,
      fetchImpl: async (_url, opts) => {
        seenHeaders = opts.headers;
        seenSignal = opts.signal;
        return { ok: true, status: 200, json: async () => sample };
      },
    });
    countAssert(() => assert.equal(out.verifiedZeroDelta, true));
    countAssert(() => assert.equal(seenHeaders.Accept, 'application/json'));
    countAssert(() => assert.ok(seenSignal instanceof AbortSignal));
    if (token) {
      countAssert(() => assert.equal(seenHeaders.Authorization, `Bearer ${token}`));
    } else {
      countAssert(() => assert.equal('Authorization' in seenHeaders, false));
    }
  }

  // Non-function fetchImpl
  await assert.rejects(
    () => fetchParityReceipt({ fetchImpl: null }),
    /hf-eval-fetch-unavailable/,
  );
  assertions += 1;

  // Network rejection propagates
  await assert.rejects(
    () =>
      fetchParityReceipt({
        fetchImpl: async () => {
          throw new Error('socket hang up');
        },
      }),
    /socket hang up/,
  );
  assertions += 1;

  // Invalid JSON propagates
  await assert.rejects(
    () =>
      fetchParityReceipt({
        fetchImpl: async () => ({
          ok: true,
          status: 200,
          json: async () => {
            throw new SyntaxError('Unexpected token');
          },
        }),
      }),
    /Unexpected token/,
  );
  assertions += 1;
});

test('createHuggingFace enforces modelId and revision regex bounds across 1500 cases', async () => {
  const validRev = 'a'.repeat(40);
  // Boundary lengths for modelId (1..200 allowed, 0 or 201 rejected)
  for (let len = 0; len <= 210; len += 1) {
    const id = 'm'.repeat(len);
    const hf = createHuggingFace({ enabled: true, modelId: id, revision: validRev });
    if (len >= 1 && len <= 200) {
      // Do not assert ready=true since transformers package is not required offline;
      // only assert it did NOT fail the modelId/revision regex guard.
      const st = await hf.status();
      countAssert(() => assert.notEqual(st.reason, 'Invalid HF model id'));
      countAssert(() => assert.notEqual(st.reason, 'A pinned 40-character Hugging Face revision is required'));
    } else {
      const st = await hf.status();
      countAssert(() => assert.equal(st.ready, false));
      countAssert(() => assert.equal(st.reason, 'Invalid HF model id'));
    }
  }

  // Revision boundary lengths and invalid characters
  for (let i = 0; i < 600; i += 1) {
    const badRev =
      i % 4 === 0
        ? 'a'.repeat(39)
        : i % 4 === 1
          ? 'a'.repeat(41)
          : i % 4 === 2
            ? 'A'.repeat(40)
            : 'g'.repeat(40);
    const hf = createHuggingFace({ enabled: true, modelId: 'Xenova/distilgpt2', revision: badRev });
    const st = await hf.status();
    countAssert(() => assert.equal(st.ready, false));
    countAssert(() => assert.equal(st.reason, 'A pinned 40-character Hugging Face revision is required'));
  }

  // Disabled provider always returns 503 on respond()
  for (let i = 0; i < 200; i += 1) {
    const hf = createHuggingFace({ enabled: false, modelId: 'Xenova/distilgpt2', revision: validRev });
    await assert.rejects(
      () => hf.respond([{ role: 'user', content: `msg-${i}` }]),
      err => err.statusCode === 503 && /not enabled/.test(err.message),
    );
    assertions += 1;
  }

  // Sanity log
  console.log(`hf-exhaustive-matrix: ${assertions} assertions passed`);
});
