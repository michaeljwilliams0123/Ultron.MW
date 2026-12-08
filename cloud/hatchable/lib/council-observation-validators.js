import { createHash } from 'node:crypto';

const REPOSITORY = 'michaeljwilliams0123/Ultron.MW';
const REPOSITORY_ID = 1424939667;
const REPOSITORY_ENDPOINT = '/repos/' + REPOSITORY;
const REF = 'refs/heads/main';
const REF_ENDPOINT = REPOSITORY_ENDPOINT + '/git/ref/heads/main';
const SHA = /^[a-f0-9]{40}$/;
const KEY = /^[a-f0-9]{64}$/;
const OBJECTIVE = /^[A-Za-z0-9._:-]{3,80}$/;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

const exactId = (value) => typeof value === 'string' && KEY.test(value);
const sameRepo = (x) => x?.repository === REPOSITORY && x.repositoryId === REPOSITORY_ID;
const exact = (value, pattern) => typeof value === 'string' && pattern.test(value);
const hash = (domain, value) =>
  createHash('sha256').update(domain + '\n').update(JSON.stringify(value)).digest('hex');

function parseTime(value) {
  if (typeof value !== 'string' || !ISO.test(value)) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) && new Date(ms).toISOString() === value ? ms : null;
}

export function bindCouncilReadSequence(attempt, reads) {
  if (!exactId(attempt?.id)) return null;
  const start = parseTime(attempt.startedAt);
  const end = parseTime(attempt.expiresAt);
  if (start === null || end === null || start >= end) return null;
  let prior = null;
  const ids = new Set();
  const sequence = [];
  for (const read of reads) {
    const observed = parseTime(read?.observedAt);
    if (
      read?.attemptId !== attempt.id ||
      !exactId(read.readId) ||
      ids.has(read.readId) ||
      observed === null ||
      observed < start ||
      observed >= end ||
      (prior !== null && observed <= prior)
    ) {
      return null;
    }
    prior = observed;
    ids.add(read.readId);
    sequence.push({ readId: read.readId, observedAt: read.observedAt });
  }
  return { attemptId: attempt.id, startedAt: attempt.startedAt, expiresAt: attempt.expiresAt, sequence };
}

function canonicalNames(input, limit) {
  if (!Array.isArray(input) || input.length > limit) return null;
  const names = Array.from(input);
  if (names.some((n) => typeof n !== 'string' || n.length < 1 || n.length > 50 || n.trim() !== n || /[\x00-\x1f\x7f]/.test(n))) {
    return null;
  }
  if (new Set(names.map((n) => n.toLowerCase())).size !== names.length) return null;
  return names.sort();
}

function normalizeEffectIntent(intent) {
  if (!sameRepo(intent) || !exact(intent.objectiveId, OBJECTIVE) ||
    !exact(intent.executionKey, KEY) || !exact(intent.sourceSha, SHA)) {
    return null;
  }
  const task = {
    repository: REPOSITORY,
    repositoryId: REPOSITORY_ID,
    objectiveId: intent.objectiveId,
    executionKey: intent.executionKey,
    sourceSha: intent.sourceSha,
    role: intent.role,
    operation: intent.operation
  };
  if (task.role === 'Builder' && task.operation === 'branch.create' &&
    exact(intent.branch, /^ultron\/council-builder-[a-z0-9][a-z0-9-]{0,89}$/) &&
    intent.expectedSha === task.sourceSha) {
    return {
      ...task,
      resource: 'refs/heads/' + intent.branch,
      expectedSha: intent.expectedSha,
      endpoint: '/repos/' + REPOSITORY + '/git/ref/heads/' + intent.branch
    };
  }
  if (task.role === 'Steward' && task.operation === 'issue.label' &&
    Number.isSafeInteger(intent.issueNumber) && intent.issueNumber > 0) {
    const labels = canonicalNames(intent.labels, 25);
    if (labels?.length) {
      return {
        ...task,
        resource: 'issue:' + intent.issueNumber,
        labels,
        endpoint: '/repos/' + REPOSITORY + '/issues/' + intent.issueNumber + '/labels'
      };
    }
  }
  return null;
}

const exactScope = (snapshot, scope) =>
  sameRepo(snapshot) && snapshot.endpoint === scope.endpoint && snapshot.complete === true;

export function buildEffectObservation(intent, readback) {
  if (!readback || typeof readback !== 'object' || Array.isArray(readback)) {
    return { ok: false, reason: 'readback-scope-incomplete' };
  }
  const { before, after } = readback;
  const scope = normalizeEffectIntent(intent);
  if (!scope) return { ok: false, reason: 'intent-out-of-scope' };
  if (!exactScope(before, scope) || !exactScope(after, scope)) {
    return { ok: false, reason: 'readback-scope-incomplete' };
  }
  const sequence = bindCouncilReadSequence(intent.attempt, [before, after]);
  if (!sequence) return { ok: false, reason: 'readback-attempt-or-order-unverified' };

  let evidence;
  let observation;
  if (scope.operation === 'branch.create') {
    if (
      before.status !== 404 ||
      before.body !== null ||
      after.status !== 200 ||
      after.body?.ref !== scope.resource ||
      after.body?.object?.type !== 'commit' ||
      after.body.object.sha !== scope.expectedSha
    ) {
      return { ok: false, reason: 'branch-absence-or-sha-unverified' };
    }
    observation = 'exact-branch-sha-match';
    evidence = { beforeStatus: 404, afterStatus: 200, observedSha: after.body.object.sha };
  } else {
    const labels = (r) =>
      r.status === 200 && Array.isArray(r.body)
        ? canonicalNames(Array.from(r.body, (l) => l?.name), 500)
        : null;
    const prior = labels(before);
    const current = labels(after);
    if (!prior || !current) return { ok: false, reason: 'label-inventory-unverified' };
    const priorSet = new Set(prior);
    const expected = [...new Set([...prior, ...scope.labels])].sort();
    const added = scope.labels.filter((name) => !priorSet.has(name));
    if (!added.length || expected.length !== current.length || expected.some((name, i) => name !== current[i])) {
      return { ok: false, reason: 'label-delta-not-exact-additive' };
    }
    observation = 'additive-label-presence';
    evidence = { beforeLabels: prior, afterLabels: current, addedLabels: added };
  }

  const metadata = {
    schema: 'ultron.council.effect-observation.v2',
    attemptId: sequence.attemptId,
    observation,
    role: scope.role,
    operation: scope.operation,
    repository: scope.repository,
    repositoryId: scope.repositoryId,
    objectiveId: scope.objectiveId,
    executionKey: scope.executionKey,
    resource: scope.resource,
    intentDigest: hash('ultron.council.effect-intent.v2', {
      scope,
      attemptId: sequence.attemptId,
      startedAt: sequence.startedAt,
      expiresAt: sequence.expiresAt
    }),
    observationDigest: hash('ultron.council.effect-evidence.v2', { scope, evidence, sequence }),
    actorAttributionVerified: false,
    appReceipt: false,
    authorizesExecution: false,
    repairsHistoricalRecord: false
  };
  return { ok: true, observation: Object.freeze(metadata) };
}

export function verifyEffectObservation(observation, intent, readback) {
  if (!observation || typeof observation !== 'object' || Array.isArray(observation)) return false;
  const result = buildEffectObservation(intent, readback);
  if (!result.ok) return false;
  const given = Object.getOwnPropertyDescriptors(observation);
  const expected = result.observation;
  return (
    Reflect.ownKeys(given).length === Object.keys(expected).length &&
    Object.entries(expected).every(
      ([k, v]) =>
        Object.hasOwn(given, k) &&
        given[k].enumerable === true &&
        Object.hasOwn(given[k], 'value') &&
        given[k].value === v
    )
  );
}

export function buildSentinelObservation(request, evidence) {
  if (
    request?.op !== 'github.repo.inspect' ||
    request.role !== 'Sentinel' ||
    typeof request.sourceSha !== 'string' ||
    !SHA.test(request.sourceSha) ||
    typeof request.objectiveId !== 'string' ||
    !OBJECTIVE.test(request.objectiveId)
  ) {
    return { ok: false, reason: 'sentinel-task-invalid' };
  }
  const { first, metadata, last } = evidence ?? {};
  if (
    first?.endpoint !== REF_ENDPOINT ||
    metadata?.endpoint !== REPOSITORY_ENDPOINT ||
    last?.endpoint !== REF_ENDPOINT
  ) {
    return { ok: false, reason: 'sentinel-endpoint-mismatch' };
  }
  const sequence = bindCouncilReadSequence(request.attempt, [first, metadata, last]);
  if (!sequence) return { ok: false, reason: 'sentinel-attempt-or-order-unverified' };
  const repo = metadata.response;
  if (repo?.id !== REPOSITORY_ID || repo.full_name !== REPOSITORY || repo.default_branch !== 'main') {
    return { ok: false, reason: 'sentinel-repository-mismatch' };
  }
  if (
    [first, last].some(
      ({ response: r }) => r?.ref !== REF || r.object?.type !== 'commit' || r.object.sha !== request.sourceSha
    )
  ) {
    return { ok: false, reason: 'sentinel-exact-main-mismatch' };
  }
  const payload = {
    schema: 'ultron.council.worker-observation.v2',
    attemptId: sequence.attemptId,
    provenance: 'worker-observation',
    role: 'Sentinel',
    operation: 'github.repo.inspect',
    objectiveId: request.objectiveId,
    repository: REPOSITORY,
    repositoryId: REPOSITORY_ID,
    repositoryEndpoint: REPOSITORY_ENDPOINT,
    ref: REF,
    refEndpoint: REF_ENDPOINT,
    admittedSha: request.sourceSha,
    observedSha: first.response.object.sha,
    method: 'exact-repository-ref-double-read',
    independentReview: false,
    appReceipt: false,
    authorizesExecution: false
  };
  return {
    ok: true,
    receipt: Object.freeze({
      ...payload,
      observationDigest: hash('ultron.council.worker-observation.v2', { payload, sequence })
    })
  };
}

export function verifySentinelObservation(receipt, request, evidence) {
  if (!receipt || typeof receipt !== 'object' || Array.isArray(receipt)) return false;
  const expected = buildSentinelObservation(request, evidence).receipt;
  if (!expected) return false;
  const fields = Object.getOwnPropertyDescriptors(receipt);
  return (
    Reflect.ownKeys(fields).length === Object.keys(expected).length &&
    Object.entries(expected).every(([key, value]) => {
      const field = fields[key];
      return field?.enumerable === true && Object.hasOwn(field, 'value') && field.value === value;
    })
  );
}
