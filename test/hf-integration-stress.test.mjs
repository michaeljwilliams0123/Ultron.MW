import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ALLOWED_HF_EVAL_DATASET,
  DEFAULT_PARITY_RECEIPT_PATH,
  buildDatasetResolveUrl,
  validateParityReceipt,
  fetchParityReceipt,
} from '../src/hf-eval-dataset.mjs';
import { createHuggingFace } from '../src/providers/huggingface.mjs';

const FULL_20261219_RECEIPT = {
  schema: 'ultron.parity-receipt.v1',
  observedAt: '2026-12-19T15:25:00Z',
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
    brain_authority_grants: { hatchable: 28, neon: 28, delta: 0 },
    brain_composio_principals: { hatchable: 2, neon: 2, delta: 0 },
    brain_council_assessments: { hatchable: 749, neon: 749, delta: 0 },
    brain_council_cases: { hatchable: 107, neon: 107, delta: 0 },
    brain_council_execution_events: { hatchable: 157, neon: 157, delta: 0 },
    brain_council_executions: { hatchable: 53, neon: 53, delta: 0 },
    brain_deep_objectives: { hatchable: 4, neon: 4, delta: 0 },
    brain_deployment_release_receipts: { hatchable: 16, neon: 16, delta: 0 },
    brain_events: { hatchable: 10770, neon: 10770, delta: 0 },
    brain_github_approval_nonces: { hatchable: 928, neon: 928, delta: 0 },
    brain_mcp_provider_writes: { hatchable: 2, neon: 2, delta: 0 },
    brain_notes: { hatchable: 167, neon: 167, delta: 0 },
    brain_owner_autonomy_profile: { hatchable: 1, neon: 1, delta: 0 },
    brain_owner_passkey_challenges: { hatchable: 27, neon: 27, delta: 0 },
    brain_owner_passkey_enrollments: { hatchable: 21, neon: 21, delta: 0 },
    brain_owner_passkeys: { hatchable: 2, neon: 2, delta: 0 },
    brain_release_dispatch_nonces: { hatchable: 11, neon: 11, delta: 0 },
    brain_release_dispatch_windows: { hatchable: 8, neon: 8, delta: 0 },
    brain_research_observations: { hatchable: 7, neon: 7, delta: 0 },
    brain_runtime_control: { hatchable: 1, neon: 1, delta: 0 },
    brain_scheduler_slots: { hatchable: 870, neon: 870, delta: 0 },
    brain_signed_admission_guard: { hatchable: 1, neon: 1, delta: 0 },
    brain_signed_inbox: { hatchable: 3, neon: 3, delta: 0 },
    brain_standing_policy_challenges: { hatchable: 4, neon: 4, delta: 0 },
    brain_tasks: { hatchable: 2933, neon: 2933, delta: 0 },
    browser_acceptance_effects: { hatchable: 1, neon: 1, delta: 0 },
    c06_live_receipts: { hatchable: 3, neon: 3, delta: 0 },
    council_room_jobs: { hatchable: 124, neon: 124, delta: 0 },
    council_room_messages: { hatchable: 125, neon: 125, delta: 0 },
    council_room_threads: { hatchable: 6, neon: 6, delta: 0 },
    github_idempotent_executions: { hatchable: 2, neon: 2, delta: 0 },
    github_pr_comment_executions: { hatchable: 6, neon: 6, delta: 0 },
    governance_acceptance_receipts: { hatchable: 48, neon: 48, delta: 0 },
    hf_lab_cache: { hatchable: 1, neon: 1, delta: 0 },
    mahoraga_actions: { hatchable: 9, neon: 9, delta: 0 },
    owner_vault: { hatchable: 77, neon: 77, delta: 0 },
  },
  paidBudgetCents: 0,
};

let totalChecks = 0;

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle(arr, rng) {
  const out = arr.slice();
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

test('full 36-table 2026-12-19 parity receipt validates and is immutable', () => {
  const out = validateParityReceipt(FULL_20261219_RECEIPT);
  assert.equal(out.tableCount, 36);
  assert.equal(out.verifiedZeroDelta, true);
  assert.equal(out.autoPromotion, false);
  assert.equal(out.paidBudgetCents, 0);
  assert.equal(out.datasetRepo, ALLOWED_HF_EVAL_DATASET);
  assert.equal(Object.isFrozen(out), true);
  assert.match(out.digest, /^[a-f0-9]{64}$/);
  totalChecks += 7;
});

test('1000 key-order permutations produce identical SHA-256 digest', () => {
  const rng = mulberry32(20261219);
  const baseline = validateParityReceipt(FULL_20261219_RECEIPT);
  const keys = Object.keys(FULL_20261219_RECEIPT.exactCutoverCounts);

  for (let i = 0; i < 1000; i += 1) {
    const reordered = {};
    for (const k of shuffle(keys, rng)) {
      reordered[k] = { ...FULL_20261219_RECEIPT.exactCutoverCounts[k] };
    }
    const candidate = validateParityReceipt({
      ...FULL_20261219_RECEIPT,
      exactCutoverCounts: reordered,
    });
    assert.equal(candidate.digest, baseline.digest);
    assert.equal(candidate.tableCount, 36);
    totalChecks += 2;
  }
});

test('1000 adversarial URL allowlist, traversal, and revision cases fail closed', () => {
  let checks = 0;
  const badRepos = [
    '', ' ', 'other/repo', `${ALLOWED_HF_EVAL_DATASET} `, ` ${ALLOWED_HF_EVAL_DATASET}`,
    `${ALLOWED_HF_EVAL_DATASET}/extra`, 'themahoragawilliams/ultron-mw-eval-lab',
    'TheMahoragaWilliams/ultron-mw-eval-lab\n', 'https://huggingface.co/datasets/TheMahoragaWilliams/ultron-mw-eval-lab',
    '../../etc/passwd', null, 123, {}, [],
  ];
  for (const repo of badRepos) {
    assert.throws(() => buildDatasetResolveUrl({ datasetRepo: repo }), /not-allowlisted/);
    checks += 1;
  }

  const badPaths = [
    '', '/leading.json', 'a//b.json', '../x.json', 'a/../b.json', 'a/b/..',
    'a\\b.json', 'a?x=1', 'a#frag', 'a b.json', '.hidden.json', 'a%2fb.json',
    'parity/2026\n.json', 'parity/\0.json', '-dash.json', '_under.json',
  ];
  for (const path of badPaths) {
    assert.throws(() => buildDatasetResolveUrl({ path }), /invalid-dataset-path/);
    checks += 1;
  }

  const badRevisions = [
    '', 'main/dev', '../main', 'a..b', 'main?foo=bar', 'main#hash', 'main ', ' main',
    'main\n', 'a\\b', 'ref@1', 'ref:1', 'ref%2f1',
  ];
  for (const revision of badRevisions) {
    assert.throws(() => buildDatasetResolveUrl({ revision }), /invalid-revision/);
    checks += 1;
  }

  for (let i = 0; i < 480; i += 1) {
    const segs = Array.from({ length: (i % 4) + 1 }, (_, s) => `dir_${i}_${s}`);
    const p = `${segs.join('/')}/file-${i}.json`;
    const rev = i % 2 === 0 ? `v${i}.0-rc_${i % 5}` : `${i.toString(16).padStart(40, 'a')}`;
    const url = buildDatasetResolveUrl({ path: p, revision: rev });
    const parsed = new URL(url);
    assert.equal(parsed.hostname, 'huggingface.co');
    assert.ok(parsed.pathname.startsWith(`/datasets/${ALLOWED_HF_EVAL_DATASET}/resolve/`));
    checks += 2;
  }
  assert.ok(checks >= 1000, `expected >= 1000 URL checks, got ${checks}`);
  totalChecks += checks;
});

test('1000+ receipt delta, negative count, budget, pause, rollback, and SHA fuzz cases fail closed', () => {
  const rng = mulberry32(42069);
  const tables = Object.keys(FULL_20261219_RECEIPT.exactCutoverCounts);
  let checks = 0;

  for (let i = 0; i < 500; i += 1) {
    const tbl = tables[Math.floor(rng() * tables.length)];
    const base = FULL_20261219_RECEIPT.exactCutoverCounts[tbl];
    const drift = (i % 7) + 1;
    const mutated = {
      ...FULL_20261219_RECEIPT,
      exactCutoverCounts: {
        ...FULL_20261219_RECEIPT.exactCutoverCounts,
        [tbl]: i % 2 === 0
          ? { hatchable: base.hatchable + drift, neon: base.neon, delta: 0 }
          : { hatchable: base.hatchable, neon: base.neon + drift, delta: drift },
      },
    };
    assert.throws(() => validateParityReceipt(mutated), new RegExp(`parity-delta-detected:${tbl}`));
    checks += 1;
  }

  for (let i = 0; i < 150; i += 1) {
    const tbl = tables[i % tables.length];
    const badVal = i % 5 === 0 ? -1 - i
      : i % 5 === 1 ? NaN
      : i % 5 === 2 ? Infinity
      : i % 5 === 3 ? '100'
      : 1.5;
    assert.throws(() => validateParityReceipt({
      ...FULL_20261219_RECEIPT,
      exactCutoverCounts: {
        ...FULL_20261219_RECEIPT.exactCutoverCounts,
        [tbl]: { hatchable: badVal, neon: badVal, delta: 0 },
      },
    }), new RegExp(`invalid-table-entry:${tbl}`));
    checks += 1;
  }

  for (let i = 1; i <= 150; i += 1) {
    assert.throws(
      () => validateParityReceipt({ ...FULL_20261219_RECEIPT, paidBudgetCents: i % 2 === 0 ? i : -i }),
      /nonzero-paid-budget/,
    );
    checks += 1;
  }

  for (let i = 0; i < 150; i += 1) {
    const badSha = i % 3 === 0 ? 'a'.repeat(39)
      : i % 3 === 1 ? 'a'.repeat(41)
      : `G${'a'.repeat(39)}`;
    assert.throws(
      () => validateParityReceipt({
        ...FULL_20261219_RECEIPT,
        github: { ...FULL_20261219_RECEIPT.github, mainSha: badSha },
      }),
      /invalid-main-sha/,
    );
    checks += 1;
  }

  const badFlags = [false, null, undefined, 1, 'true', 0];
  for (let i = 0; i < 50; i += 1) {
    const v = badFlags[i % badFlags.length];
    assert.throws(
      () => validateParityReceipt({
        ...FULL_20261219_RECEIPT,
        source: { ...FULL_20261219_RECEIPT.source, runtimeControlPaused: v },
      }),
      /source-not-paused/,
    );
    assert.throws(
      () => validateParityReceipt({
        ...FULL_20261219_RECEIPT,
        target: { ...FULL_20261219_RECEIPT.target, rollbackUntouched: v },
      }),
      /rollback-not-protected/,
    );
    checks += 2;
  }

  totalChecks += checks;
});

test('fetchParityReceipt rejects all non-2xx HTTP status codes (100-599 excluding 200-299)', async () => {
  let checks = 0;
  for (let status = 100; status <= 599; status += 1) {
    if (status >= 200 && status <= 299) {
      const ok = await fetchParityReceipt({
        token: status % 2 === 0 ? 'hf_test' : '',
        fetchImpl: async (_url, init) => {
          if (status % 2 === 0) assert.equal(init.headers.Authorization, 'Bearer hf_test');
          else assert.equal(init.headers.Authorization, undefined);
          return { ok: true, json: async () => FULL_20261219_RECEIPT };
        },
      });
      assert.equal(ok.verifiedZeroDelta, true);
      checks += 2;
    } else {
      await assert.rejects(
        () => fetchParityReceipt({ fetchImpl: async () => ({ ok: false, status }) }),
        new RegExp(`fetch-failed:${status}`),
      );
      checks += 1;
    }
  }
  totalChecks += checks;
});

test('createHuggingFace enforces disabled, modelId, and 40-char revision guards across 1200 cases', async () => {
  let checks = 0;
  const goodRev = '7cf7a08e84396c2c172c325fb48f53fb6fc74e69';

  for (let i = 0; i < 400; i += 1) {
    const adapter = createHuggingFace({ enabled: false, modelId: `org/m-${i}`, revision: goodRev });
    const st = await adapter.status();
    assert.equal(st.ready, false);
    assert.equal(st.provider, 'huggingface');
    checks += 2;
  }

  for (let i = 0; i < 400; i += 1) {
    const badRev = i % 4 === 0 ? null
      : i % 4 === 1 ? 'a'.repeat((i % 39) + 1)
      : i % 4 === 2 ? 'A'.repeat(40)
      : `main-${i}`;
    const adapter = createHuggingFace({ enabled: true, modelId: 'Xenova/distilgpt2', revision: badRev });
    const st = await adapter.status();
    assert.equal(st.ready, false);
    assert.match(st.reason, /40-character.*revision/i);
    checks += 2;
  }

  for (let i = 0; i < 400; i += 1) {
    const badModel = i % 4 === 0 ? ''
      : i % 4 === 1 ? 'a'.repeat(201 + (i % 20))
      : i % 4 === 2 ? `bad model ${i}`
      : `bad;rm${i}`;
    const adapter = createHuggingFace({ enabled: true, modelId: badModel, revision: goodRev });
    const st = await adapter.status();
    assert.equal(st.ready, false);
    assert.match(st.reason, /Invalid HF model id/i);
    checks += 2;
  }

  totalChecks += checks;
  console.log(`hf-integration-stress: ${totalChecks} assertions passed`);
});
