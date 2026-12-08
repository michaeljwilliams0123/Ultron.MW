import { randomBytes } from 'node:crypto';
import { readGithubPublic } from './github-public-read.js';
import {
  buildEffectObservation,
  verifyEffectObservation,
  buildSentinelObservation,
  verifySentinelObservation
} from './council-observation-validators.js';

const REPOSITORY = 'michaeljwilliams0123/Ultron.MW';
const REPOSITORY_ID = 1424939667;
const SHA40 = /^[a-f0-9]{40}$/;
const HEX64 = /^[a-f0-9]{64}$/;
const OBJECTIVE = /^[A-Za-z0-9._:-]{3,80}$/;
const BRANCH_RE = /^ultron\/council-builder-[a-z0-9][a-z0-9-]{0,89}$/;
const FORBIDDEN_WORKER_FIELDS = ['readback', 'evidence', 'before', 'after', 'first', 'metadata', 'last', 'startedAt', 'expiresAt'];

const randomHex64 = () => randomBytes(32).toString('hex');
const fail = (reason) => ({ ok: false, reason });

function hasForbiddenWorkerEvidence(body) {
  return FORBIDDEN_WORKER_FIELDS.some((k) => body && Object.hasOwn(body, k) && body[k] !== undefined);
}

async function readGithubSnapshot(path, { fetchImpl } = {}) {
  try {
    const data = await readGithubPublic(path, { fetchImpl });
    return { status: 200, body: data };
  } catch (err) {
    if (err?.message === 'github-status-404') {
      return { status: 404, body: null };
    }
    throw err;
  }
}

function isoAt(ms) {
  return new Date(ms).toISOString();
}

export async function issueObservationAttempt(db, body, { identity, fetchImpl = fetch, now = Date.now } = {}) {
  if (!db || typeof db.query !== 'function') throw new Error('db-invalid');
  if (!identity?.actor) return fail('identity-required');
  if (!body || typeof body !== 'object' || Array.isArray(body)) return fail('request-invalid');
  if (Object.hasOwn(body, 'attemptId') || hasForbiddenWorkerEvidence(body)) {
    return fail('worker-readback-not-authoritative');
  }

  const { role, operation, objectiveId, sourceSha, executionKey, branch, issueNumber, labels } = body;
  const ttlSeconds = body.ttlSeconds === undefined ? 120 : body.ttlSeconds;
  if (!['Builder', 'Steward', 'Sentinel'].includes(role) ||
      typeof objectiveId !== 'string' || !OBJECTIVE.test(objectiveId) ||
      typeof sourceSha !== 'string' || !SHA40.test(sourceSha) ||
      !Number.isSafeInteger(ttlSeconds) || ttlSeconds < 10 || ttlSeconds > 600) {
    return fail('attempt-request-invalid');
  }

  let scope = {};
  let beforeEndpoint = null;
  let normalizedExecutionKey = null;

  if (role === 'Sentinel') {
    if (operation !== 'github.repo.inspect' || executionKey !== undefined) {
      return fail('attempt-scope-invalid');
    }
  } else {
    if (typeof executionKey !== 'string' || !HEX64.test(executionKey)) {
      return fail('execution-key-invalid');
    }
    const execRes = await db.query(
      'SELECT execution_key, role_id, operation, source_sha, state FROM brain_council_executions WHERE execution_key = $1',
      [executionKey]
    );
    const execRow = execRes.rows[0];
    if (!execRow || execRow.role_id !== role || execRow.operation !== operation ||
        execRow.source_sha !== sourceSha || execRow.state === 'failed' || execRow.state === 'planned') {
      return fail('execution-lease-mismatch');
    }
    normalizedExecutionKey = executionKey;

    if (role === 'Builder') {
      if (operation !== 'branch.create' || typeof branch !== 'string' || !BRANCH_RE.test(branch)) {
        return fail('attempt-scope-invalid');
      }
      scope = { branch };
      beforeEndpoint = '/git/ref/heads/' + branch;
    } else {
      if (operation !== 'issue.label' || !Number.isSafeInteger(issueNumber) || issueNumber <= 0 ||
          !Array.isArray(labels) || labels.length === 0 || labels.length > 25) {
        return fail('attempt-scope-invalid');
      }
      scope = { issueNumber, labels };
      beforeEndpoint = '/issues/' + issueNumber + '/labels';
    }
  }

  const startedMs = now();
  const expiresMs = startedMs + ttlSeconds * 1000;
  const attemptId = randomHex64();

  let beforeSnapshot = null;
  let beforeReadId = null;
  let beforeObservedAt = null;

  if (beforeEndpoint) {
    const snap = await readGithubSnapshot(beforeEndpoint, { fetchImpl });
    beforeReadId = randomHex64();
    const beforeMs = Math.max(now(), startedMs + 1);
    if (beforeMs >= expiresMs) return fail('attempt-expired');
    beforeObservedAt = isoAt(beforeMs);
    beforeSnapshot = {
      repository: REPOSITORY,
      repositoryId: REPOSITORY_ID,
      endpoint: '/repos/' + REPOSITORY + beforeEndpoint,
      complete: true,
      status: snap.status,
      body: snap.body
    };
  }

  await db.query(
    `INSERT INTO brain_council_observation_attempts
      (attempt_id, execution_key, role_id, operation, objective_id, source_sha, scope,
       issued_by_actor, started_at, expires_at, before_snapshot, before_read_id, before_observed_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10,$11::jsonb,$12,$13)`,
    [
      attemptId, normalizedExecutionKey, role, operation, objectiveId, sourceSha, JSON.stringify(scope),
      identity.actor, isoAt(startedMs), isoAt(expiresMs),
      beforeSnapshot ? JSON.stringify(beforeSnapshot) : null,
      beforeReadId, beforeObservedAt
    ]
  );

  return {
    ok: true,
    attempt: {
      attemptId,
      role,
      operation,
      objectiveId,
      sourceSha,
      executionKey: normalizedExecutionKey,
      startedAt: isoAt(startedMs),
      expiresAt: isoAt(expiresMs)
    }
  };
}

export async function revokeObservationAttempt(db, body, { identity, now = Date.now } = {}) {
  if (!db || typeof db.query !== 'function') throw new Error('db-invalid');
  if (!identity?.actor) return fail('identity-required');
  if (!body || typeof body.attemptId !== 'string' || !HEX64.test(body.attemptId)) {
    return fail('attempt-id-invalid');
  }
  const res = await db.query(
    'UPDATE brain_council_observation_attempts SET revoked_at = $1 WHERE attempt_id = $2 AND revoked_at IS NULL RETURNING attempt_id, revoked_at',
    [isoAt(now()), body.attemptId]
  );
  if (!res.rows[0]) return fail('attempt-not-found-or-revoked');
  return { ok: true, attemptId: res.rows[0].attempt_id, revokedAt: res.rows[0].revoked_at };
}

export async function readObservation(db, body) {
  if (!db || typeof db.query !== 'function') throw new Error('db-invalid');
  if (typeof body?.attemptId === 'string' && HEX64.test(body.attemptId)) {
    const res = await db.query('SELECT * FROM brain_council_observations WHERE attempt_id = $1', [body.attemptId]);
    return res.rows[0] || null;
  }
  if (typeof body?.observationDigest === 'string' && HEX64.test(body.observationDigest)) {
    const res = await db.query('SELECT * FROM brain_council_observations WHERE observation_digest = $1', [body.observationDigest]);
    return res.rows[0] || null;
  }
  return null;
}

export async function recordObservation(db, body, { identity, fetchImpl = fetch, now = Date.now } = {}) {
  if (!db || typeof db.query !== 'function') throw new Error('db-invalid');
  if (!identity?.actor) return fail('identity-required');
  if (!body || typeof body !== 'object' || Array.isArray(body)) return fail('request-invalid');
  if (hasForbiddenWorkerEvidence(body)) return fail('worker-readback-not-authoritative');
  if (typeof body.attemptId !== 'string' || !HEX64.test(body.attemptId)) return fail('attempt-id-invalid');

  const attemptRes = await db.query(
    'SELECT * FROM brain_council_observation_attempts WHERE attempt_id = $1',
    [body.attemptId]
  );
  const lease = attemptRes.rows[0];
  if (!lease) return fail('attempt-not-found');
  if (lease.revoked_at) return fail('attempt-revoked');

  const currentMs = now();
  const startedMs = Date.parse(lease.started_at);
  const expiresMs = Date.parse(lease.expires_at);
  if (!Number.isFinite(startedMs) || !Number.isFinite(expiresMs) || currentMs >= expiresMs) {
    return fail('attempt-expired');
  }

  if (body.role !== lease.role_id || body.operation !== lease.operation ||
      body.objectiveId !== lease.objective_id || body.sourceSha !== lease.source_sha ||
      (lease.execution_key && body.executionKey !== lease.execution_key)) {
    return fail('attempt-scope-mismatch');
  }

  const existingRes = await db.query(
    'SELECT * FROM brain_council_observations WHERE attempt_id = $1',
    [lease.attempt_id]
  );
  if (existingRes.rows[0]) {
    return {
      ok: true,
      deduplicated: true,
      observation: existingRes.rows[0].observation,
      record: existingRes.rows[0]
    };
  }

  const attemptObj = {
    id: lease.attempt_id,
    startedAt: isoAt(startedMs),
    expiresAt: isoAt(expiresMs)
  };
  const scope = lease.scope || {};

  let verifiedRecord = null;
  let readSequence = null;

  if (lease.role_id === 'Sentinel') {
    const firstSnap = await readGithubPublic('/git/ref/heads/main', { fetchImpl });
    const firstMs = Math.max(now(), startedMs);
    if (firstMs >= expiresMs) return fail('attempt-expired');
    const metaSnap = await readGithubPublic('/', { fetchImpl });
    const metaMs = Math.max(now(), firstMs + 1);
    if (metaMs >= expiresMs) return fail('attempt-expired');
    const lastSnap = await readGithubPublic('/git/ref/heads/main', { fetchImpl });
    const lastMs = Math.max(now(), metaMs + 1);
    if (lastMs >= expiresMs) return fail('attempt-expired');

    const first = {
      endpoint: '/repos/' + REPOSITORY + '/git/ref/heads/main',
      readId: randomHex64(),
      attemptId: lease.attempt_id,
      observedAt: isoAt(firstMs),
      response: firstSnap
    };
    const metadata = {
      endpoint: '/repos/' + REPOSITORY,
      readId: randomHex64(),
      attemptId: lease.attempt_id,
      observedAt: isoAt(metaMs),
      response: metaSnap
    };
    const last = {
      endpoint: '/repos/' + REPOSITORY + '/git/ref/heads/main',
      readId: randomHex64(),
      attemptId: lease.attempt_id,
      observedAt: isoAt(lastMs),
      response: lastSnap
    };
    const reqObj = {
      op: 'github.repo.inspect',
      role: 'Sentinel',
      sourceSha: lease.source_sha,
      objectiveId: lease.objective_id,
      attempt: attemptObj
    };
    const evidence = { first, metadata, last };
    const built = buildSentinelObservation(reqObj, evidence);
    if (!built.ok || !verifySentinelObservation(built.receipt, reqObj, evidence)) {
      return fail(built.reason || 'sentinel-observation-invalid');
    }
    verifiedRecord = built.receipt;
    readSequence = [
      { readId: first.readId, observedAt: first.observedAt },
      { readId: metadata.readId, observedAt: metadata.observedAt },
      { readId: last.readId, observedAt: last.observedAt }
    ];
  } else {
    const beforeMs = Date.parse(lease.before_observed_at);
    if (!lease.before_snapshot || !lease.before_read_id || !Number.isFinite(beforeMs)) {
      return fail('attempt-before-snapshot-missing');
    }
    const before = {
      ...lease.before_snapshot,
      readId: lease.before_read_id,
      attemptId: lease.attempt_id,
      observedAt: isoAt(beforeMs)
    };
    const afterPath = lease.role_id === 'Builder'
      ? '/git/ref/heads/' + scope.branch
      : '/issues/' + scope.issueNumber + '/labels';
    const afterSnap = await readGithubSnapshot(afterPath, { fetchImpl });
    const afterMs = Math.max(now(), beforeMs + 1);
    if (afterMs >= expiresMs) return fail('attempt-expired');
    const after = {
      repository: REPOSITORY,
      repositoryId: REPOSITORY_ID,
      endpoint: '/repos/' + REPOSITORY + afterPath,
      complete: true,
      readId: randomHex64(),
      attemptId: lease.attempt_id,
      observedAt: isoAt(afterMs),
      status: afterSnap.status,
      body: afterSnap.body
    };
    const intent = {
      repository: REPOSITORY,
      repositoryId: REPOSITORY_ID,
      objectiveId: lease.objective_id,
      executionKey: lease.execution_key,
      sourceSha: lease.source_sha,
      role: lease.role_id,
      operation: lease.operation,
      attempt: attemptObj,
      ...(lease.role_id === 'Builder'
        ? { branch: scope.branch, expectedSha: lease.source_sha }
        : { issueNumber: scope.issueNumber, labels: scope.labels })
    };
    const readback = { before, after };
    const built = buildEffectObservation(intent, readback);
    if (!built.ok || !verifyEffectObservation(built.observation, intent, readback)) {
      return fail(built.reason || 'effect-observation-invalid');
    }
    verifiedRecord = built.observation;
    readSequence = [
      { readId: before.readId, observedAt: before.observedAt },
      { readId: after.readId, observedAt: after.observedAt }
    ];
  }

  const recordedMs = Math.max(now(), Date.parse(readSequence.at(-1).observedAt));
  if (recordedMs >= expiresMs) return fail('attempt-expired');

  // Serialize admission with revocation on the same lease row. Evaluate the
  // database clock after locking so lock waits cannot extend the lease.
  const insertRes = await db.query(
    `WITH locked_attempt AS MATERIALIZED (
       SELECT revoked_at, expires_at FROM brain_council_observation_attempts
       WHERE attempt_id = $2 FOR UPDATE
     )
     INSERT INTO brain_council_observations
      (observation_digest, attempt_id, execution_key, role_id, operation, objective_id,
       source_sha, schema_version, observation, read_sequence, oidc_actor, oidc_workflow, recorded_at)
     SELECT $1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10::jsonb,$11,$12,$13::timestamptz
     FROM locked_attempt
     WHERE revoked_at IS NULL AND expires_at > GREATEST($13::timestamptz, clock_timestamp())
     ON CONFLICT DO NOTHING
     RETURNING *`,
    [
      verifiedRecord.observationDigest,
      lease.attempt_id,
      lease.execution_key || null,
      lease.role_id,
      lease.operation,
      lease.objective_id,
      lease.source_sha,
      verifiedRecord.schema,
      JSON.stringify(verifiedRecord),
      JSON.stringify(readSequence),
      identity.actor,
      identity.workflow || identity.source || 'council-oidc',
      isoAt(recordedMs)
    ]
  );

  if (!insertRes.rows[0]) {
    const latest = (await db.query(
      'SELECT * FROM brain_council_observation_attempts WHERE attempt_id = $1', [lease.attempt_id]
    )).rows[0];
    if (!latest) return fail('attempt-not-found');
    if (latest.revoked_at) return fail('attempt-revoked');
    const dedup = await readObservation(db, { attemptId: lease.attempt_id });
    if (!dedup) return fail('attempt-expired');
    return {
      ok: true,
      deduplicated: true,
      observation: dedup.observation,
      record: dedup
    };
  }

  return {
    ok: true,
    deduplicated: false,
    observation: verifiedRecord,
    record: insertRes.rows[0]
  };
}
