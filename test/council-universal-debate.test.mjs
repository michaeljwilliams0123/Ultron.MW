import test from 'node:test';
import assert from 'node:assert/strict';
import {
  runUniversalCouncilDebate,
  debateRecordedCouncil,
  buildUniversalDebateTranscript,
} from '../src/engine/council-universal-debate.mjs';

const SHA = 'a'.repeat(40);
const task = { taskId: 'canary-42', sourceSha: SHA, objective: 'Review bounded change' };
const ROLES = [
  'ultron-builder', 'ultron-generator', 'ultron-skeptic', 'ultron-sentinel',
  'ultron-predictor', 'ultron-companion', 'ultron-steward',
];

function position(over = {}) {
  return {
    conclusion: 'proceed',
    confidence: 0.9,
    evidenceRefs: ['test:canary-42'],
    assumptions: [],
    unknowns: [],
    dissentTags: [],
    ...over,
  };
}

function persona(mutator = () => {}) {
  return async (args) => {
    const next = position();
    mutator(next, args);
    return {
      roleId: args.roleId,
      sourceSha: args.sourceSha,
      creditCost: 0,
      modelInvocations: 0,
      position: next,
    };
  };
}

function assertAdvisory(receipt) {
  assert.equal(receipt.schema, 'ultron.council-universal-debate.v1');
  assert.equal(receipt.authorized, false);
  assert.equal(receipt.githubWritePerformed, false);
  assert.equal(receipt.autoCommitEligible, false);
  assert.equal(receipt.creditCost, 0);
  assert.equal(receipt.modelInvocations, 0);
  assert.equal(receipt.paidFallbackAttempted, false);
  assert.equal(receipt.identityEvidence, 'not-proven');
  assert.equal(receipt.verifiedIndependentRoleCount, 0);
}

test('opening agreement converges in one round and does not invent a rebuttal', async () => {
  const receipt = await runUniversalCouncilDebate(task, { runPersona: persona(), paidBudgetUsd: 0 });
  assert.equal(receipt.status, 'converged');
  assert.equal(receipt.decision, 'proceed');
  assert.equal(receipt.rounds.length, 1);
  assert.equal(receipt.rounds[0].positions.length, 7);
  assert.equal(new Set(receipt.rounds[0].positions.map(item => item.individualId)).size, 7);
  assertAdvisory(receipt);
  const transcript = buildUniversalDebateTranscript(receipt);
  assert.equal(transcript.rebuttalCount, 0);
  assert.doesNotMatch(transcript.transcript, /Rebuttal to/);
});

test('unresolved dissent is preserved and cannot be talked into proceed', async () => {
  const receipt = await runUniversalCouncilDebate(task, {
    maxRounds: 3,
    paidBudgetUsd: 0,
    runPersona: persona((next, args) => {
      if (args.round > 1 && args.roleId === 'ultron-builder') {
        next.conclusion = 'proceed';
        next.dissentTags = [];
        next.unknowns = [];
      }
      if (args.roleId === 'ultron-skeptic' || args.round === 1) {
        next.conclusion = 'hold';
        next.dissentTags = ['security-gap'];
        next.unknowns = ['provider-absent'];
      }
    }),
  });
  assert.equal(receipt.decision, 'hold');
  assert.equal(receipt.status, 'stalled');
  assert.ok(receipt.preservedDissent.includes('security-gap'));
  assert.ok(receipt.preservedUnknowns.includes('provider-absent'));
  assert.equal(receipt.dissentPreserved, true);
  assert.ok(receipt.rounds.at(-1).openDissent.includes('security-gap'));
  assertAdvisory(receipt);
  const transcript = buildUniversalDebateTranscript(receipt);
  assert.ok(transcript.rebuttalCount >= 1);
  assert.match(transcript.transcript, /Rebuttal to security-gap/);
});

test('a repeated round fingerprint stalls instead of becoming consensus', async () => {
  const receipt = await runUniversalCouncilDebate(task, {
    maxRounds: 4,
    runPersona: persona((next) => {
      next.conclusion = 'hold';
      next.dissentTags = ['watch-alert'];
    }),
  });
  assert.equal(receipt.status, 'stalled');
  assert.equal(receipt.decision, 'hold');
  assert.equal(receipt.rounds.length, 2);
  assert.equal(receipt.rounds[0].fingerprint, receipt.rounds[1].fingerprint);
});

test('changing rebuttal evidence without closing the tag exhausts on hold', async () => {
  const receipt = await runUniversalCouncilDebate(task, {
    maxRounds: 2,
    runPersona: persona((next, args) => {
      next.conclusion = 'hold';
      next.dissentTags = ['watch-alert'];
      next.evidenceRefs = ['test:canary-42', `rebuttal-round-${args.round}`];
    }),
  });
  assert.equal(receipt.status, 'exhausted');
  assert.equal(receipt.decision, 'hold');
  assert.equal(receipt.rounds.length, 2);
  assert.notEqual(receipt.rounds[0].fingerprint, receipt.rounds[1].fingerprint);
  assert.ok(receipt.rounds[1].openDissent.includes('watch-alert'));
});

test('caller evidence can close an exact tag and only then allow convergence', async () => {
  const receipt = await runUniversalCouncilDebate(task, {
    maxRounds: 3,
    evidenceUpdates: [{ closes: 'security-gap', evidenceRef: 'evidence:security-gap-closed' }],
    runPersona: persona((next, args) => {
      if (args.round === 1) {
        next.conclusion = 'hold';
        next.dissentTags = ['security-gap'];
        return;
      }
      next.conclusion = 'proceed';
      next.dissentTags = [];
      next.unknowns = [];
    }),
  });
  assert.equal(receipt.status, 'converged');
  assert.equal(receipt.decision, 'proceed');
  assert.ok(receipt.preservedDissent.includes('security-gap'));
  assert.equal(receipt.rounds.at(-1).openDissent.length, 0);
  assert.ok(receipt.rounds.at(-1).positions.every(item =>
    item.evidenceRefs.includes('evidence:security-gap-closed')));
});

test('stale SHA, paid budget, and paid persona calls block with no fallback', async () => {
  let paidCalls = 0;
  const paidBudget = await runUniversalCouncilDebate(task, {
    paidBudgetUsd: 1,
    runPersona: async () => { paidCalls += 1; return {}; },
  });
  assert.equal(paidBudget.status, 'blocked');
  assert.equal(paidBudget.reason, 'paid-budget-rejected');
  assert.equal(paidCalls, 0);
  assertAdvisory(paidBudget);

  const paidPersona = await runUniversalCouncilDebate(task, {
    paidBudgetUsd: 0,
    runPersona: async (args) => ({
      roleId: args.roleId,
      sourceSha: args.sourceSha,
      creditCost: 0.01,
      modelInvocations: 1,
      position: position(),
    }),
  });
  assert.equal(paidPersona.status, 'blocked');
  assert.equal(paidPersona.reason, 'paid-provider-rejected');
  assert.equal(paidPersona.paidFallbackAttempted, false);

  const stale = await runUniversalCouncilDebate(task, {
    runPersona: async (args) => ({
      roleId: args.roleId,
      sourceSha: 'b'.repeat(40),
      position: position(),
    }),
  });
  assert.equal(stale.status, 'blocked');
  assert.equal(stale.reason, 'stale-source-sha');
  assert.equal(JSON.stringify(stale).includes('private-adapter-error'), false);
});

test('stop, timeout, and missing executor do not authorize a partial debate', async () => {
  let roundsSeen = 0;
  const stopped = await runUniversalCouncilDebate(task, {
    runPersona: persona((next, args) => { roundsSeen = args.round; }),
    stop: () => roundsSeen >= 1,
  });
  assert.equal(stopped.status, 'stopped');
  assert.equal(stopped.decision, 'hold');
  assert.equal(stopped.rounds.length, 1);

  const timedOut = await runUniversalCouncilDebate(task, {
    roleTimeoutMs: 20,
    runPersona: () => new Promise(() => {}),
  });
  assert.equal(timedOut.status, 'blocked');
  assert.equal(timedOut.reason, 'role-execution-or-evidence-unavailable');
  assert.equal(timedOut.rounds.length, 0);

  const missing = await runUniversalCouncilDebate(task, {});
  assert.equal(missing.status, 'blocked');
  assert.equal(missing.reason, 'provider-execution-unavailable');
});

test('invalid context is rejected before any persona call', async () => {
  let calls = 0;
  const runPersona = async () => { calls += 1; return {}; };
  await assert.rejects(
    runUniversalCouncilDebate({ ...task, sourceSha: 'latest' }, { runPersona }),
    /council-debate-context-invalid/,
  );
  await assert.rejects(
    runUniversalCouncilDebate(task, { runPersona, maxRounds: 9 }),
    /council-debate-rounds-invalid/,
  );
  assert.equal(calls, 0);
});

test('recorded positions replay the same hold without changing publication authority', () => {
  const positions = ROLES.map(individualId => ({
    individualId,
    conclusion: individualId === 'ultron-sentinel' ? 'hold' : 'proceed',
    confidence: 0.9,
    evidenceRefs: ['plan:sha256:abc'],
    assumptions: [],
    unknowns: [],
    dissentTags: individualId === 'ultron-sentinel' ? ['watch-alert'] : [],
  }));
  const receipt = debateRecordedCouncil(task, positions, { maxRounds: 3 });
  assert.equal(receipt.status, 'stalled');
  assert.equal(receipt.decision, 'hold');
  assert.equal(receipt.authorized, false);
  assert.ok(receipt.preservedDissent.includes('watch-alert'));
  const missing = debateRecordedCouncil({ ...task, sourceSha: '' }, positions);
  assert.equal(missing.status, 'blocked');
  assert.equal(missing.reason, 'missing-source-sha');
});
