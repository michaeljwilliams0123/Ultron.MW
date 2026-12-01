import { createHash } from 'node:crypto';
import { COUNCIL_ROLES } from '../council-publication.mjs';
import { createCollectivePosition, synthesizeCollectiveDeliberation } from '../collective-cognition.mjs';

const CONTEXT_ID = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{2,79}$/;
const SHA = /^[a-f0-9]{40}$/;

function baseReceipt(taskContext, extra = {}) {
  return Object.freeze({
    schema: 'ultron.council-universal-debate.v1',
    taskId: taskContext?.taskId || null,
    sourceSha: taskContext?.sourceSha || null,
    authorized: false,
    githubWritePerformed: false,
    autoCommitEligible: false,
    creditCost: 0,
    modelInvocations: 0,
    paidFallbackAttempted: false,
    identityEvidence: 'not-proven',
    verifiedIndependentRoleCount: 0,
    dissentPreserved: false,
    preservedDissent: Object.freeze([]),
    preservedUnknowns: Object.freeze([]),
    rounds: Object.freeze([]),
    ...extra,
  });
}

async function withDeadline(action, milliseconds) {
  let timeout;
  try {
    return await Promise.race([
      Promise.resolve().then(action),
      new Promise((_, reject) => {
        timeout = setTimeout(() => reject(Error('council-role-timeout')), milliseconds);
      }),
    ]);
  } finally {
    clearTimeout(timeout);
  }
}

function roundFingerprint(positions, openDissent, openUnknowns) {
  const canonical = positions.map(p => ({
    id: p.individualId,
    c: p.conclusion,
    e: [...p.evidenceRefs],
    u: [...p.unknowns],
    d: [...p.dissentTags],
  }));
  return createHash('sha256')
    .update(JSON.stringify({ canonical, openDissent, openUnknowns }))
    .digest('hex');
}

function uniqueSorted(values) {
  return Object.freeze([...new Set(values)]);
}

export async function runUniversalCouncilDebate(taskContext, options = {}) {
  const {
    runPersona,
    maxRounds = 3,
    roleTimeoutMs = 5000,
    paidBudgetUsd = 0,
    evidenceUpdates = [],
    stop,
  } = options;

  if (!Number.isSafeInteger(roleTimeoutMs) || roleTimeoutMs < 10 || roleTimeoutMs > 20000) {
    throw Error('council-debate-timeout-invalid');
  }
  if (!Number.isSafeInteger(maxRounds) || maxRounds < 1 || maxRounds > 5) {
    throw Error('council-debate-rounds-invalid');
  }
  if (
    !taskContext ||
    typeof taskContext !== 'object' ||
    !CONTEXT_ID.test(taskContext.taskId || '') ||
    !SHA.test(taskContext.sourceSha || '') ||
    typeof taskContext.objective !== 'string' ||
    !taskContext.objective.trim() ||
    taskContext.objective.length > 500
  ) {
    throw Error('council-debate-context-invalid');
  }

  if (paidBudgetUsd !== 0) {
    return baseReceipt(taskContext, { status: 'blocked', decision: 'hold', reason: 'paid-budget-rejected' });
  }
  if (typeof runPersona !== 'function') {
    return baseReceipt(taskContext, { status: 'blocked', decision: 'hold', reason: 'provider-execution-unavailable' });
  }

  const rounds = [];
  const allDissent = new Set();
  const allUnknowns = new Set();
  const closedByEvidence = new Set();

  for (let round = 1; round <= maxRounds; round += 1) {
    const prevRound = rounds.at(-1) || null;
    const applicableUpdates = prevRound
      ? evidenceUpdates.filter(u => u && prevRound.openDissent.includes(u.closes) && typeof u.evidenceRef === 'string' && u.evidenceRef)
      : [];
    for (const u of applicableUpdates) closedByEvidence.add(u.closes);
    const addedEvidenceRefs = applicableUpdates.map(u => u.evidenceRef);

    const prior = Object.freeze(
      (prevRound?.positions || []).map(x =>
        Object.freeze({
          individualId: x.individualId,
          fingerprint: x.fingerprint,
          conclusion: x.conclusion,
          evidenceRefs: [...x.evidenceRefs],
          unknowns: [...x.unknowns],
          dissentTags: [...x.dissentTags],
        }),
      ),
    );

    const positions = [];
    for (const roleId of COUNCIL_ROLES) {
      let result;
      try {
        result = await withDeadline(
          () =>
            runPersona(
              Object.freeze({
                roleId,
                round,
                taskId: taskContext.taskId,
                sourceSha: taskContext.sourceSha,
                objective: taskContext.objective,
                prior,
                openDissent: prevRound ? prevRound.openDissent : Object.freeze([]),
              }),
            ),
          roleTimeoutMs,
        );
      } catch {
        return baseReceipt(taskContext, {
          status: 'blocked',
          decision: 'hold',
          reason: 'role-execution-or-evidence-unavailable',
          rounds: Object.freeze(rounds),
          preservedDissent: uniqueSorted([...allDissent]),
          preservedUnknowns: uniqueSorted([...allUnknowns]),
          dissentPreserved: allDissent.size > 0,
        });
      }

      if (!result || result.roleId !== roleId || !result.position) {
        return baseReceipt(taskContext, { status: 'blocked', decision: 'hold', reason: 'role-execution-or-evidence-unavailable' });
      }
      if (result.sourceSha !== taskContext.sourceSha) {
        return baseReceipt(taskContext, { status: 'blocked', decision: 'hold', reason: 'stale-source-sha' });
      }
      if (Number(result.creditCost || 0) > 0 || Number(result.modelInvocations || 0) > 0) {
        return baseReceipt(taskContext, { status: 'blocked', decision: 'hold', reason: 'paid-provider-rejected', paidFallbackAttempted: false });
      }

      const mergedRefs = [...(result.position.evidenceRefs || []), ...addedEvidenceRefs];
      let pos;
      try {
        pos = createCollectivePosition({
          individualId: roleId,
          conclusion: result.position.conclusion,
          confidence: result.position.confidence,
          evidenceRefs: mergedRefs,
          assumptions: result.position.assumptions,
          unknowns: result.position.unknowns,
          dissentTags: result.position.dissentTags,
        });
      } catch {
        return baseReceipt(taskContext, { status: 'blocked', decision: 'hold', reason: 'role-execution-or-evidence-unavailable' });
      }
      positions.push(pos);
    }

    if (positions.length !== COUNCIL_ROLES.length || new Set(positions.map(p => p.individualId)).size !== COUNCIL_ROLES.length) {
      return baseReceipt(taskContext, { status: 'blocked', decision: 'hold', reason: 'incomplete-council-observation' });
    }

    try {
      synthesizeCollectiveDeliberation({ positions });
    } catch {
      return baseReceipt(taskContext, { status: 'blocked', decision: 'hold', reason: 'invalid-council-deliberation' });
    }

    const roundDissent = new Set();
    const roundUnknowns = new Set();
    for (const p of positions) {
      for (const d of p.dissentTags) { roundDissent.add(d); allDissent.add(d); }
      for (const u of p.unknowns) { roundUnknowns.add(u); allUnknowns.add(u); }
    }
    const openDissent = uniqueSorted([...roundDissent]);
    const openUnknowns = uniqueSorted([...roundUnknowns]);
    const fingerprint = roundFingerprint(positions, openDissent, openUnknowns);

    rounds.push(
      Object.freeze({
        round,
        positions: Object.freeze(positions),
        openDissent,
        openUnknowns,
        fingerprint,
      }),
    );

    if (typeof stop === 'function' && stop(round)) {
      return baseReceipt(taskContext, {
        status: 'stopped',
        decision: 'hold',
        rounds: Object.freeze(rounds),
        preservedDissent: uniqueSorted([...allDissent]),
        preservedUnknowns: uniqueSorted([...allUnknowns]),
        dissentPreserved: allDissent.size > 0,
      });
    }

    const unclosedPriorDissent = [...allDissent].filter(tag => !closedByEvidence.has(tag) && !openDissent.includes(tag));
    const allProceed = positions.every(p => p.conclusion === 'proceed');
    if (allProceed && openDissent.length === 0 && openUnknowns.length === 0 && unclosedPriorDissent.length === 0) {
      return baseReceipt(taskContext, {
        status: 'converged',
        decision: 'proceed',
        rounds: Object.freeze(rounds),
        preservedDissent: uniqueSorted([...allDissent]),
        preservedUnknowns: uniqueSorted([...allUnknowns]),
        dissentPreserved: allDissent.size > 0,
      });
    }

    if (prevRound && prevRound.fingerprint === fingerprint) {
      return baseReceipt(taskContext, {
        status: 'stalled',
        decision: 'hold',
        rounds: Object.freeze(rounds),
        preservedDissent: uniqueSorted([...allDissent]),
        preservedUnknowns: uniqueSorted([...allUnknowns]),
        dissentPreserved: allDissent.size > 0,
      });
    }
  }

  return baseReceipt(taskContext, {
    status: 'exhausted',
    decision: 'hold',
    rounds: Object.freeze(rounds),
    preservedDissent: uniqueSorted([...allDissent]),
    preservedUnknowns: uniqueSorted([...allUnknowns]),
    dissentPreserved: allDissent.size > 0,
  });
}

export function debateRecordedCouncil(taskContext, positions = [], options = {}) {
  const maxRounds = options.maxRounds ?? 3;
  if (!Number.isSafeInteger(maxRounds) || maxRounds < 1 || maxRounds > 5) {
    throw Error('council-debate-rounds-invalid');
  }
  if (!taskContext || typeof taskContext !== 'object' || !SHA.test(taskContext.sourceSha || '')) {
    return baseReceipt(taskContext, { status: 'blocked', decision: 'hold', reason: 'missing-source-sha' });
  }
  const normalized = [];
  const allDissent = new Set();
  const allUnknowns = new Set();
  for (const p of positions) {
    const pos = createCollectivePosition(p);
    normalized.push(pos);
    for (const d of pos.dissentTags) allDissent.add(d);
    for (const u of pos.unknowns) allUnknowns.add(u);
  }
  const openDissent = uniqueSorted([...allDissent]);
  const openUnknowns = uniqueSorted([...allUnknowns]);
  const allProceed = normalized.length === COUNCIL_ROLES.length && normalized.every(p => p.conclusion === 'proceed');
  const converged = allProceed && openDissent.length === 0 && openUnknowns.length === 0;
  const roundEntry = Object.freeze({
    round: 1,
    positions: Object.freeze(normalized),
    openDissent,
    openUnknowns,
    fingerprint: roundFingerprint(normalized, openDissent, openUnknowns),
  });
  return baseReceipt(taskContext, {
    status: converged ? 'converged' : 'stalled',
    decision: converged ? 'proceed' : 'hold',
    rounds: Object.freeze([roundEntry]),
    preservedDissent: openDissent,
    preservedUnknowns: openUnknowns,
    dissentPreserved: openDissent.length > 0,
  });
}

export function buildUniversalDebateTranscript(receipt) {
  const lines = [];
  let rebuttalCount = 0;
  const rounds = receipt?.rounds || [];
  for (let i = 0; i < rounds.length; i += 1) {
    const r = rounds[i];
    lines.push(`Round ${r.round} (${r.fingerprint.slice(0, 8)}):`);
    if (i > 0) {
      const prevDissent = rounds[i - 1].openDissent || [];
      for (const tag of prevDissent) {
        rebuttalCount += 1;
        lines.push(`Rebuttal to ${tag}`);
      }
    }
    for (const p of r.positions || []) {
      lines.push(`- ${p.individualId}: ${p.conclusion} (${p.confidence})`);
    }
  }
  return Object.freeze({
    rebuttalCount,
    transcript: lines.join('\n'),
  });
}
