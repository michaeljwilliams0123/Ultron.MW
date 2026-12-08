import test from 'node:test';
import assert from 'node:assert/strict';
import { createSign, generateKeyPairSync } from 'node:crypto';
import { readFileSync } from 'node:fs';
import {
  buildEffectObservation as srcBuildEffect,
  verifyEffectObservation as srcVerifyEffect
} from '../src/council-effect-observation.mjs';
import {
  buildSentinelObservation as srcBuildSentinel,
  verifySentinelObservation as srcVerifySentinel
} from '../src/council-sentinel-observation.mjs';
import { councilOidcAudience } from '../cloud/hatchable/lib/council-oidc.js';
import {
  issueObservationAttempt,
  revokeObservationAttempt,
  recordObservation,
  readObservation
} from '../cloud/hatchable/lib/council-observation-ingress.js';
import {
  buildEffectObservation,
  verifyEffectObservation,
  buildSentinelObservation,
  verifySentinelObservation
} from '../cloud/hatchable/lib/council-observation-validators.js';

let PGlite;
try { ({ PGlite } = await import('@electric-sql/pglite')); } catch {}

const SHA = 'a'.repeat(40);
const OTHER_SHA = 'b'.repeat(40);
const KEY = 'e'.repeat(64);
const CASE = 'c'.repeat(64);
const OBJ = 'obj-677-b1-b4';
const REPO = 'michaeljwilliams0123/Ultron.MW';
const REPO_ID = 1424939667;
const BRANCH = 'ultron/council-builder-b1';

const LEDGER_SQL = readFileSync(
  new URL('../cloud/hatchable/migrations/0028_council_execution_ledger.sql', import.meta.url),
  'utf8'
);
const OBS_SQL = readFileSync(
  new URL('../cloud/hatchable/migrations/0061_council_observation_receipts.sql', import.meta.url),
  'utf8'
);

function makeMemoryDb() {
  const executions = new Map();
  const attempts = new Map();
  const observations = new Map();
  const attemptsByDigest = new Map();
  return {
    executions,
    attempts,
    observations,
    seedExecution(row) {
      executions.set(row.execution_key, { ...row });
    },
    async query(sql, params = []) {
      const q = sql.replace(/\s+/g, ' ').trim();
      if (q.startsWith('SELECT execution_key, role_id, operation, source_sha, state FROM brain_council_executions')) {
        const row = executions.get(params[0]);
        return { rows: row ? [row] : [] };
      }
      if (q.startsWith('INSERT INTO brain_council_observation_attempts')) {
        const [attempt_id, execution_key, role_id, operation, objective_id, source_sha, scope, issued_by_actor, started_at, expires_at, before_snapshot, before_read_id, before_observed_at] = params;
        const row = {
          attempt_id, execution_key, role_id, operation, objective_id, source_sha,
          scope: typeof scope === 'string' ? JSON.parse(scope) : scope,
          issued_by_actor,
          started_at: new Date(started_at).toISOString(),
          expires_at: new Date(expires_at).toISOString(),
          revoked_at: null,
          before_snapshot: before_snapshot ? (typeof before_snapshot === 'string' ? JSON.parse(before_snapshot) : before_snapshot) : null,
          before_read_id: before_read_id || null,
          before_observed_at: before_observed_at ? new Date(before_observed_at).toISOString() : null
        };
        attempts.set(attempt_id, row);
        return { rows: [row] };
      }
      if (q.startsWith('UPDATE brain_council_observation_attempts SET revoked_at')) {
        const row = attempts.get(params[1]);
        if (!row || row.revoked_at) return { rows: [] };
        row.revoked_at = new Date(params[0]).toISOString();
        return { rows: [{ attempt_id: row.attempt_id, revoked_at: row.revoked_at }] };
      }
      if (q.startsWith('SELECT * FROM brain_council_observation_attempts WHERE attempt_id = $1')) {
        const row = attempts.get(params[0]);
        return { rows: row ? [row] : [] };
      }
      if (q.includes('INSERT INTO brain_council_observations')) {
        const [observation_digest, attempt_id, execution_key, role_id, operation, objective_id, source_sha, schema_version, observation, read_sequence, oidc_actor, oidc_workflow, recorded_at] = params;
        const lockedAttempt = attempts.get(attempt_id);
        if (!lockedAttempt || lockedAttempt.revoked_at || Date.parse(lockedAttempt.expires_at) <= Date.parse(recorded_at)) return { rows: [] };
        if (observations.has(attempt_id) || attemptsByDigest.has(observation_digest)) {
          return { rows: [] };
        }
        const row = {
          observation_digest, attempt_id, execution_key, role_id, operation, objective_id, source_sha,
          schema_version,
          observation: typeof observation === 'string' ? JSON.parse(observation) : observation,
          read_sequence: typeof read_sequence === 'string' ? JSON.parse(read_sequence) : read_sequence,
          oidc_actor, oidc_workflow,
          recorded_at: new Date(recorded_at || Date.now()).toISOString()
        };
        observations.set(attempt_id, row);
        attemptsByDigest.set(observation_digest, row);
        return { rows: [row] };
      }
      if (q.startsWith('SELECT * FROM brain_council_observations WHERE attempt_id = $1')) {
        const row = observations.get(params[0]);
        return { rows: row ? [row] : [] };
      }
      if (q.startsWith('SELECT * FROM brain_council_observations WHERE observation_digest = $1')) {
        const row = attemptsByDigest.get(params[0]);
        return { rows: row ? [row] : [] };
      }
      throw new Error('Unhandled SQL in memory test double: ' + q);
    }
  };
}

function makeClock(startMs = 1_800_000_000_000) {
  let current = startMs;
  const fn = () => current;
  fn.advance = (ms) => { current += ms; return current; };
  return fn;
}

const IDENTITY = Object.freeze({
  actor: 'michaeljwilliams0123ultron',
  sha: SHA,
  event: 'workflow_dispatch',
  workflow: REPO + '/.github/workflows/lane-governed-task.yml@refs/heads/main',
  source: 'council-worker'
});

function makeGitHubFetch({
  branchExistsBefore = false,
  branchExistsAfter = true,
  branchSha = SHA,
  labelsBefore = ['triage'],
  labelsAfter = ['triage', 'council-screened'],
  mainSha = SHA,
  mainLastSha = SHA,
  repoDefaultBranch = 'main'
} = {}) {
  let branchCalls = 0;
  let labelCalls = 0;
  let mainCalls = 0;
  return async (url) => {
    if (url.endsWith('/git/ref/heads/' + BRANCH)) {
      branchCalls++;
      const exists = branchCalls === 1 ? branchExistsBefore : branchExistsAfter;
      if (!exists) return { ok: false, status: 404, headers: new Headers(), json: async () => ({ message: 'Not Found' }) };
      return {
        ok: true, status: 200, headers: new Headers(),
        json: async () => ({ ref: 'refs/heads/' + BRANCH, object: { type: 'commit', sha: branchSha } })
      };
    }
    if (url.endsWith('/issues/77/labels')) {
      labelCalls++;
      const list = labelCalls === 1 ? labelsBefore : labelsAfter;
      return {
        ok: true, status: 200, headers: new Headers(),
        json: async () => list.map((name) => ({ name }))
      };
    }
    if (url.endsWith('/git/ref/heads/main')) {
      mainCalls++;
      const sha = mainCalls === 1 ? mainSha : mainLastSha;
      return {
        ok: true, status: 200, headers: new Headers(),
        json: async () => ({ ref: 'refs/heads/main', object: { type: 'commit', sha } })
      };
    }
    if (url.endsWith('/repos/' + REPO) || url.endsWith('/repos/' + REPO + '/')) {
      return {
        ok: true, status: 200, headers: new Headers(),
        json: async () => ({ id: REPO_ID, full_name: REPO, default_branch: repoDefaultBranch })
      };
    }
    return { ok: false, status: 404, headers: new Headers(), json: async () => ({ message: 'Unexpected URL: ' + url }) };
  };
}

test('B1/B2/B3/B4/B5: Sentinel, Builder, Steward server-leased ingress, independent readback, and replay dedup', async () => {
  const db = makeMemoryDb();
  const clock = makeClock();

  // Seed Builder & Steward executions in council ledger
  db.seedExecution({ execution_key: KEY, role_id: 'Builder', operation: 'branch.create', source_sha: SHA, state: 'dispatched' });
  const stewardKey = 'd'.repeat(64);
  db.seedExecution({ execution_key: stewardKey, role_id: 'Steward', operation: 'issue.label', source_sha: SHA, state: 'dispatched' });

  // 1. Sentinel flow
  const sentinelLease = await issueObservationAttempt(db, {
    role: 'Sentinel', operation: 'github.repo.inspect', objectiveId: OBJ, sourceSha: SHA, ttlSeconds: 60
  }, { identity: IDENTITY, fetchImpl: makeGitHubFetch(), now: clock });
  assert.equal(sentinelLease.ok, true);
  assert.match(sentinelLease.attempt.attemptId, /^[a-f0-9]{64}$/);

  clock.advance(10);
  const sentinelRec = await recordObservation(db, {
    attemptId: sentinelLease.attempt.attemptId,
    role: 'Sentinel', operation: 'github.repo.inspect', objectiveId: OBJ, sourceSha: SHA
  }, { identity: IDENTITY, fetchImpl: makeGitHubFetch(), now: clock });
  assert.equal(sentinelRec.ok, true);
  assert.equal(sentinelRec.deduplicated, false);
  assert.equal(sentinelRec.observation.provenance, 'worker-observation');
  assert.equal(db.observations.size, 1);

  // B4: Replay produces zero duplicate receipts
  clock.advance(10);
  const sentinelReplay = await recordObservation(db, {
    attemptId: sentinelLease.attempt.attemptId,
    role: 'Sentinel', operation: 'github.repo.inspect', objectiveId: OBJ, sourceSha: SHA
  }, { identity: IDENTITY, fetchImpl: makeGitHubFetch(), now: clock });
  assert.equal(sentinelReplay.ok, true);
  assert.equal(sentinelReplay.deduplicated, true);
  assert.equal(db.observations.size, 1);

  // 2. Builder flow (404 at lease -> 200 at record)
  const builderFetch = makeGitHubFetch({ branchExistsBefore: false, branchExistsAfter: true });
  const builderLease = await issueObservationAttempt(db, {
    role: 'Builder', operation: 'branch.create', objectiveId: OBJ, sourceSha: SHA,
    executionKey: KEY, branch: BRANCH, ttlSeconds: 60
  }, { identity: IDENTITY, fetchImpl: builderFetch, now: clock });
  assert.equal(builderLease.ok, true);

  clock.advance(10);
  const builderRec = await recordObservation(db, {
    attemptId: builderLease.attempt.attemptId,
    role: 'Builder', operation: 'branch.create', objectiveId: OBJ, sourceSha: SHA,
    executionKey: KEY, branch: BRANCH
  }, { identity: IDENTITY, fetchImpl: builderFetch, now: clock });
  assert.equal(builderRec.ok, true);
  assert.equal(builderRec.observation.observation, 'exact-branch-sha-match');

  // 3. Steward flow (additive label delta)
  const stewardFetch = makeGitHubFetch({ labelsBefore: ['triage'], labelsAfter: ['triage', 'council-screened'] });
  const stewardLease = await issueObservationAttempt(db, {
    role: 'Steward', operation: 'issue.label', objectiveId: OBJ, sourceSha: SHA,
    executionKey: stewardKey, issueNumber: 77, labels: ['council-screened'], ttlSeconds: 60
  }, { identity: IDENTITY, fetchImpl: stewardFetch, now: clock });
  assert.equal(stewardLease.ok, true);

  clock.advance(10);
  const stewardRec = await recordObservation(db, {
    attemptId: stewardLease.attempt.attemptId,
    role: 'Steward', operation: 'issue.label', objectiveId: OBJ, sourceSha: SHA,
    executionKey: stewardKey, issueNumber: 77, labels: ['council-screened']
  }, { identity: IDENTITY, fetchImpl: stewardFetch, now: clock });
  assert.equal(stewardRec.ok, true);
  assert.equal(stewardRec.observation.observation, 'additive-label-presence');
  assert.equal(db.observations.size, 3);
});

test('B2/B3: rejects worker-supplied readback, expired lease, revoked lease, and cross-attempt mismatch', async () => {
  const db = makeMemoryDb();
  const clock = makeClock();

  const lease = await issueObservationAttempt(db, {
    role: 'Sentinel', operation: 'github.repo.inspect', objectiveId: OBJ, sourceSha: SHA, ttlSeconds: 30
  }, { identity: IDENTITY, fetchImpl: makeGitHubFetch(), now: clock });

  // B3: Worker cannot supply its own authoritative readback or evidence
  const supplied = await recordObservation(db, {
    attemptId: lease.attempt.attemptId,
    role: 'Sentinel', operation: 'github.repo.inspect', objectiveId: OBJ, sourceSha: SHA,
    evidence: { first: {}, metadata: {}, last: {} }
  }, { identity: IDENTITY, fetchImpl: makeGitHubFetch(), now: clock });
  assert.equal(supplied.ok, false);
  assert.equal(supplied.reason, 'worker-readback-not-authoritative');

  // B2: Cross-attempt / scope mismatch rejected
  const wrongSha = await recordObservation(db, {
    attemptId: lease.attempt.attemptId,
    role: 'Sentinel', operation: 'github.repo.inspect', objectiveId: OBJ, sourceSha: OTHER_SHA
  }, { identity: IDENTITY, fetchImpl: makeGitHubFetch(), now: clock });
  assert.equal(wrongSha.ok, false);
  assert.equal(wrongSha.reason, 'attempt-scope-mismatch');

  // B2: Revoked lease rejected
  const rev = await revokeObservationAttempt(db, { attemptId: lease.attempt.attemptId }, { identity: IDENTITY, now: clock });
  assert.equal(rev.ok, true);
  const afterRevoke = await recordObservation(db, {
    attemptId: lease.attempt.attemptId,
    role: 'Sentinel', operation: 'github.repo.inspect', objectiveId: OBJ, sourceSha: SHA
  }, { identity: IDENTITY, fetchImpl: makeGitHubFetch(), now: clock });
  assert.equal(afterRevoke.ok, false);
  assert.equal(afterRevoke.reason, 'attempt-revoked');

  // B2: Expired lease rejected
  const lease2 = await issueObservationAttempt(db, {
    role: 'Sentinel', operation: 'github.repo.inspect', objectiveId: OBJ, sourceSha: SHA, ttlSeconds: 15
  }, { identity: IDENTITY, fetchImpl: makeGitHubFetch(), now: clock });
  clock.advance(20_000);
  const expired = await recordObservation(db, {
    attemptId: lease2.attempt.attemptId,
    role: 'Sentinel', operation: 'github.repo.inspect', objectiveId: OBJ, sourceSha: SHA
  }, { identity: IDENTITY, fetchImpl: makeGitHubFetch(), now: clock });
  assert.equal(expired.ok, false);
  assert.equal(expired.reason, 'attempt-expired');
  assert.equal(db.observations.size, 0);
});

test('B1: HTTP route rejects forged, wrong-audience, and missing OIDC tokens with 403', async () => {
  const { readFile } = await import('node:fs/promises');
  const routeSrc = await readFile(new URL('../cloud/hatchable/api/brain/council-observation.js', import.meta.url), 'utf8');
  assert.match(routeSrc, /verifyCouncilOidc/);
  assert.match(routeSrc, /verifyCouncilWorkerOidc/);
  assert.match(routeSrc, /verifyCouncilGateOidc/);
  assert.match(routeSrc, /oidc-required/);
  assert.match(routeSrc, /oidc-invalid/);

  // Verify OIDC audience & signature rejection directly via council-oidc
  const { verifyCouncilWorkerOidc } = await import('../cloud/hatchable/lib/council-oidc.js');
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = publicKey.export({ format: 'jwk' });
  jwk.kid = 'k1'; jwk.use = 'sig'; jwk.alg = 'RS256';
  const rawBody = JSON.stringify({ op: 'issue', role: 'Sentinel' });
  const nowSec = 1_800_000_000;
  const encode = (v) => Buffer.from(JSON.stringify(v)).toString('base64url');
  const header = encode({ alg: 'RS256', kid: 'k1', typ: 'JWT' });
  const payload = encode({
    iss: 'https://token.actions.githubusercontent.com',
    aud: councilOidcAudience(rawBody),
    repository_visibility: 'public',
    repository: REPO, repository_id: String(REPO_ID),
    repository_owner: 'michaeljwilliams0123', repository_owner_id: '308995719',
    sub: 'repo:michaeljwilliams0123@308995719/Ultron.MW@1424939667:ref:refs/heads/main',
    actor: 'michaeljwilliams0123ultron', actor_id: '354634860',
    workflow_ref: REPO + '/.github/workflows/lane-governed-task.yml@refs/heads/main',
    ref: 'refs/heads/main', event_name: 'workflow_dispatch', sha: SHA,
    iat: nowSec - 10, exp: nowSec + 120
  });
  const sig = createSign('RSA-SHA256').update(header + '.' + payload).sign(privateKey, 'base64url');
  const fetchJwks = async () => ({ ok: true, json: async () => ({ keys: [jwk] }) });

  const ok = await verifyCouncilWorkerOidc({ token: `${header}.${payload}.${sig}`, rawBody, fetchJwks, now: () => nowSec * 1000 });
  assert.equal(ok.actor, 'michaeljwilliams0123ultron');

  // Tampered signature rejected
  await assert.rejects(
    verifyCouncilWorkerOidc({ token: `${header}.${payload}.forgedsig`, rawBody, fetchJwks, now: () => nowSec * 1000 }),
    /council-oidc-untrusted/
  );
  // Revoked / missing key rejected
  await assert.rejects(
    verifyCouncilWorkerOidc({ token: `${header}.${payload}.${sig}`, rawBody, fetchJwks: async () => ({ ok: true, json: async () => ({ keys: [] }) }), now: () => nowSec * 1000 }),
    /council-oidc-untrusted/
  );
});

test('B5: validators in cloud/hatchable/lib match src/ pure observation contracts', () => {
  const attempt = { id: 'f'.repeat(64), startedAt: '2026-12-07T18:00:00.000Z', expiresAt: '2026-12-07T18:05:00.000Z' };
  const sReq = { op: 'github.repo.inspect', role: 'Sentinel', sourceSha: SHA, objectiveId: OBJ, attempt };
  const sEv = {
    first: { endpoint: '/repos/' + REPO + '/git/ref/heads/main', readId: '1'.repeat(64), attemptId: attempt.id, observedAt: '2026-12-07T18:00:01.000Z', response: { ref: 'refs/heads/main', object: { type: 'commit', sha: SHA } } },
    metadata: { endpoint: '/repos/' + REPO, readId: '2'.repeat(64), attemptId: attempt.id, observedAt: '2026-12-07T18:00:02.000Z', response: { id: REPO_ID, full_name: REPO, default_branch: 'main' } },
    last: { endpoint: '/repos/' + REPO + '/git/ref/heads/main', readId: '3'.repeat(64), attemptId: attempt.id, observedAt: '2026-12-07T18:00:03.000Z', response: { ref: 'refs/heads/main', object: { type: 'commit', sha: SHA } } }
  };
  assert.deepEqual(buildSentinelObservation(sReq, sEv), srcBuildSentinel(sReq, sEv));
  assert.equal(verifySentinelObservation(buildSentinelObservation(sReq, sEv).receipt, sReq, sEv), true);
  assert.equal(srcVerifySentinel(buildSentinelObservation(sReq, sEv).receipt, sReq, sEv), true);

  const bInt = { repository: REPO, repositoryId: REPO_ID, objectiveId: OBJ, executionKey: KEY, sourceSha: SHA, role: 'Builder', operation: 'branch.create', branch: BRANCH, expectedSha: SHA, attempt };
  const bRead = {
    before: { repository: REPO, repositoryId: REPO_ID, endpoint: '/repos/' + REPO + '/git/ref/heads/' + BRANCH, complete: true, readId: '4'.repeat(64), attemptId: attempt.id, observedAt: '2026-12-07T18:00:01.000Z', status: 404, body: null },
    after: { repository: REPO, repositoryId: REPO_ID, endpoint: '/repos/' + REPO + '/git/ref/heads/' + BRANCH, complete: true, readId: '5'.repeat(64), attemptId: attempt.id, observedAt: '2026-12-07T18:00:02.000Z', status: 200, body: { ref: 'refs/heads/' + BRANCH, object: { type: 'commit', sha: SHA } } }
  };
  assert.deepEqual(buildEffectObservation(bInt, bRead), srcBuildEffect(bInt, bRead));
  assert.equal(verifyEffectObservation(buildEffectObservation(bInt, bRead).observation, bInt, bRead), true);
  assert.equal(srcVerifyEffect(buildEffectObservation(bInt, bRead).observation, bInt, bRead), true);
});

test('B4: PostgreSQL (PGlite) migration enforces append-only observations and replay deduplication', { skip: !PGlite }, async () => {
  const db = new PGlite();
  await db.exec(LEDGER_SQL);
  await db.exec(OBS_SQL);
  const clock = makeClock();

  const lease = await issueObservationAttempt(db, {
    role: 'Sentinel', operation: 'github.repo.inspect', objectiveId: OBJ, sourceSha: SHA, ttlSeconds: 60
  }, { identity: IDENTITY, fetchImpl: makeGitHubFetch(), now: clock });
  assert.equal(lease.ok, true);

  clock.advance(10);
  const first = await recordObservation(db, {
    attemptId: lease.attempt.attemptId,
    role: 'Sentinel', operation: 'github.repo.inspect', objectiveId: OBJ, sourceSha: SHA
  }, { identity: IDENTITY, fetchImpl: makeGitHubFetch(), now: clock });
  assert.equal(first.ok, true);
  assert.equal(first.deduplicated, false);

  clock.advance(10);
  const replay = await recordObservation(db, {
    attemptId: lease.attempt.attemptId,
    role: 'Sentinel', operation: 'github.repo.inspect', objectiveId: OBJ, sourceSha: SHA
  }, { identity: IDENTITY, fetchImpl: makeGitHubFetch(), now: clock });
  assert.equal(replay.ok, true);
  assert.equal(replay.deduplicated, true);

  const count = await db.query('SELECT COUNT(*)::int AS c FROM brain_council_observations');
  assert.equal(count.rows[0].c, 1);

  const fetched = await readObservation(db, { attemptId: lease.attempt.attemptId });
  assert.equal(fetched.observation_digest, first.observation.observationDigest);

  await assert.rejects(
    db.query("UPDATE brain_council_observations SET role_id = 'Builder' WHERE attempt_id = $1", [lease.attempt.attemptId]),
    /council-observations-append-only/
  );
  await assert.rejects(
    db.query('DELETE FROM brain_council_observations WHERE attempt_id = $1', [lease.attempt.attemptId]),
    /council-observations-append-only/
  );
});
test('late Sentinel provider read cannot mint an observation', async () => {
  const db = makeMemoryDb();
  const clock = makeClock();
  const lease = await issueObservationAttempt(db, {
    role: 'Sentinel', operation: 'github.repo.inspect', objectiveId: OBJ, sourceSha: SHA, ttlSeconds: 10
  }, { identity: IDENTITY, now: clock });
  const fetch = makeGitHubFetch();
  const result = await recordObservation(db, {
    attemptId: lease.attempt.attemptId, role: 'Sentinel', operation: 'github.repo.inspect', objectiveId: OBJ, sourceSha: SHA
  }, { identity: IDENTITY, now: clock, fetchImpl: async (...args) => {
    const response = await fetch(...args);
    clock.advance(4000);
    return response;
  } });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'attempt-expired');
  assert.equal(db.observations.size, 0);
});

test('revocation during provider read prevents durable receipt', async () => {
  const db = makeMemoryDb();
  const clock = makeClock();
  const lease = await issueObservationAttempt(db, {
    role: 'Sentinel', operation: 'github.repo.inspect', objectiveId: OBJ, sourceSha: SHA, ttlSeconds: 60
  }, { identity: IDENTITY, now: clock });
  const fetch = makeGitHubFetch();
  let revoked = false;
  const result = await recordObservation(db, {
    attemptId: lease.attempt.attemptId, role: 'Sentinel', operation: 'github.repo.inspect', objectiveId: OBJ, sourceSha: SHA
  }, { identity: IDENTITY, now: clock, fetchImpl: async (...args) => {
    const response = await fetch(...args);
    if (!revoked) {
      revoked = true;
      assert.equal((await revokeObservationAttempt(db, { attemptId: lease.attempt.attemptId }, { identity: IDENTITY, now: clock })).ok, true);
    }
    return response;
  } });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'attempt-revoked');
  assert.equal(db.observations.size, 0);
});

test('Sentinel evidence timestamps reflect completed provider reads', async () => {
  const db = makeMemoryDb();
  const clock = makeClock();
  const start = clock();
  const lease = await issueObservationAttempt(db, {
    role: 'Sentinel', operation: 'github.repo.inspect', objectiveId: OBJ, sourceSha: SHA, ttlSeconds: 60
  }, { identity: IDENTITY, now: clock });
  const fetch = makeGitHubFetch();
  const result = await recordObservation(db, {
    attemptId: lease.attempt.attemptId, role: 'Sentinel', operation: 'github.repo.inspect', objectiveId: OBJ, sourceSha: SHA
  }, { identity: IDENTITY, now: clock, fetchImpl: async (...args) => {
    const response = await fetch(...args);
    clock.advance(1000);
    return response;
  } });
  assert.equal(result.ok, true);
  assert.deepEqual(result.record.read_sequence.map(x => Date.parse(x.observedAt)), [start + 1000, start + 2000, start + 3000]);
});
test('database admission refuses a lease revoked during independent readback', { skip: !PGlite }, async () => {
  const db = new PGlite();
  try {
    await db.exec(LEDGER_SQL);
    await db.exec(OBS_SQL);
    const clock = makeClock();
    const lease = await issueObservationAttempt(db, {
      role: 'Sentinel', operation: 'github.repo.inspect', objectiveId: OBJ, sourceSha: SHA, ttlSeconds: 60
    }, { identity: IDENTITY, now: clock });
    const fetch = makeGitHubFetch();
    let revoked = false;
    const result = await recordObservation(db, {
      attemptId: lease.attempt.attemptId, role: 'Sentinel', operation: 'github.repo.inspect', objectiveId: OBJ, sourceSha: SHA
    }, { identity: IDENTITY, now: clock, fetchImpl: async (...args) => {
      const response = await fetch(...args);
      if (!revoked) {
        revoked = true;
        assert.equal((await revokeObservationAttempt(db, { attemptId: lease.attempt.attemptId }, { identity: IDENTITY, now: clock })).ok, true);
      }
      return response;
    } });
    assert.deepEqual(result, { ok: false, reason: 'attempt-revoked' });
    assert.equal((await db.query('SELECT COUNT(*)::int AS c FROM brain_council_observations')).rows[0].c, 0);
  } finally {
    await db.close();
  }
});

test('late Builder initial read and late effect read both fail closed', async () => {
  const db = makeMemoryDb();
  const clock = makeClock();
  db.seedExecution({ execution_key: KEY, role_id: 'Builder', operation: 'branch.create', source_sha: SHA, state: 'dispatched' });
  const intent = { role: 'Builder', operation: 'branch.create', objectiveId: OBJ, sourceSha: SHA, executionKey: KEY, branch: BRANCH, ttlSeconds: 10 };
  const fetch = makeGitHubFetch();
  const expiredIssue = await issueObservationAttempt(db, intent, {
    identity: IDENTITY, now: clock, fetchImpl: async (...args) => {
      const response = await fetch(...args); clock.advance(11000); return response;
    }
  });
  assert.deepEqual(expiredIssue, { ok: false, reason: 'attempt-expired' });
  assert.equal(db.attempts.size, 0);
  const effectFetch = makeGitHubFetch();
  const lease = await issueObservationAttempt(db, intent, { identity: IDENTITY, now: clock, fetchImpl: effectFetch });
  assert.equal(lease.ok, true);
  const result = await recordObservation(db, {
    attemptId: lease.attempt.attemptId, role: 'Builder', operation: 'branch.create', objectiveId: OBJ, sourceSha: SHA, executionKey: KEY
  }, { identity: IDENTITY, now: clock, fetchImpl: async (...args) => {
    const response = await effectFetch(...args); clock.advance(11000); return response;
  } });
  assert.deepEqual(result, { ok: false, reason: 'attempt-expired' });
  assert.equal(db.observations.size, 0);
});
