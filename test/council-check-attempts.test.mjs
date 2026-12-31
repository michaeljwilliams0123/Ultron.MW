import test from 'node:test';
import assert from 'node:assert/strict';
import {
  COUNCIL_ACTIONS_APP_ID,
  COUNCIL_REQUIRED_CHECKS,
  selectCouncilCheckAttempts,
} from '../src/council-check-attempts.mjs';

const SHA = '107fb7adfa4a6a91a254323f6c941745cb470527';

function mkCheck(id, name, startedAt, completedAt, conclusion = 'success', overrides = {}) {
  return {
    id,
    name,
    head_sha: SHA,
    app: { id: COUNCIL_ACTIONS_APP_ID },
    status: 'completed',
    conclusion,
    started_at: startedAt,
    completed_at: completedAt,
    ...overrides,
  };
}

function baseChecks() {
  return COUNCIL_REQUIRED_CHECKS.map((name, i) =>
    mkCheck(100 + i, name, '2026-12-26T00:42:09Z', '2026-12-26T00:43:09Z', 'success')
  );
}

test('ignores skipped edit-event checks (including completed_at < started_at) when prior success exists', () => {
  const runs = [
    ...baseChecks(),
    ...COUNCIL_REQUIRED_CHECKS.map((name, i) =>
      mkCheck(200 + i, name, '2026-12-27T18:52:08Z', '2026-12-27T18:51:58Z', 'skipped')
    ),
  ];
  const selected = selectCouncilCheckAttempts({ total_count: runs.length, check_runs: runs }, SHA);
  assert.ok(Array.isArray(selected));
  assert.equal(selected.length, COUNCIL_REQUIRED_CHECKS.length);
  assert.ok(selected.every(c => c.conclusion === 'success' && c.id < 200));
});

test('fails closed when a required check only has skipped runs', () => {
  const runs = COUNCIL_REQUIRED_CHECKS.map((name, i) =>
    mkCheck(200 + i, name, '2026-12-27T18:52:08Z', '2026-12-27T18:51:58Z', 'skipped')
  );
  assert.equal(selectCouncilCheckAttempts({ total_count: runs.length, check_runs: runs }, SHA), null);
});

test('fails closed when a later non-skipped failure follows an earlier success', () => {
  const runs = [
    ...baseChecks(),
    mkCheck(300, 'test', '2026-12-27T18:55:00Z', '2026-12-27T18:55:30Z', 'failure'),
  ];
  assert.equal(selectCouncilCheckAttempts({ total_count: runs.length, check_runs: runs }, SHA), null);
});

test('fails closed when a skipped run has wrong head_sha or app id', () => {
  const runs = [
    ...baseChecks(),
    mkCheck(400, 'test', '2026-12-27T18:52:08Z', '2026-12-27T18:51:58Z', 'skipped', {
      head_sha: '0'.repeat(40),
    }),
  ];
  assert.equal(selectCouncilCheckAttempts({ total_count: runs.length, check_runs: runs }, SHA), null);
});

// #896 (dbfd355) semantics: a conclusion-skipped run is a non-execution (e.g. a PR body edit event) and never an
// attempt. It is still identity-checked (valid id, head, app, completed, known conclusion) but its window is never read,
// so it cannot supersede an earlier success, collide with a retry, or satisfy a check on its own. The chronology is
// built from the non-skipped runs only and the latest of those must be a success.
function select(runs) {
  return selectCouncilCheckAttempts({ total_count: runs.length, check_runs: runs }, SHA);
}

test('a later skipped run with a well-formed window does not supersede an earlier success', () => {
  // Unlike the reversed-clock case above, this window is ordinary (started < completed, after the green): before #896
  // it was the latest attempt and its non-success conclusion failed the check closed.
  const runs = [
    ...baseChecks(),
    ...COUNCIL_REQUIRED_CHECKS.map((name, i) =>
      mkCheck(200 + i, name, '2026-12-27T18:52:00Z', '2026-12-27T18:52:30Z', 'skipped')
    ),
  ];
  const selected = select(runs);
  assert.ok(Array.isArray(selected));
  assert.deepEqual(selected.map(c => c.id), [100, 101, 102, 103]);
  assert.ok(selected.every(c => c.conclusion === 'success'));
});

test('a zero-length skipped window (started_at equals completed_at) after a success is ignored', () => {
  // started_at === completed_at passes the reversed-clock rule, so before #896 this counted as the latest attempt.
  const runs = [
    ...baseChecks(),
    ...COUNCIL_REQUIRED_CHECKS.map((name, i) =>
      mkCheck(200 + i, name, '2026-12-27T18:52:00Z', '2026-12-27T18:52:00Z', 'skipped')
    ),
  ];
  const selected = select(runs);
  assert.ok(Array.isArray(selected));
  assert.deepEqual(selected.map(c => c.id), [100, 101, 102, 103]);
});

test('a skipped window never joins the overlap check, wherever it falls relative to the success', () => {
  // The success window is 2026-12-26T00:42:09Z..00:43:09Z. Each skipped window below would collide with it if skipped
  // runs were attempts; none may change the selection.
  const windows = {
    'inside the success window': ['2026-12-26T00:42:30Z', '2026-12-26T00:42:40Z'],
    'straddling the success start': ['2026-12-26T00:41:00Z', '2026-12-26T00:42:30Z'],
    'identical to the success window': ['2026-12-26T00:42:09Z', '2026-12-26T00:43:09Z'],
    'zero-length at the success completion': ['2026-12-26T00:43:09Z', '2026-12-26T00:43:09Z'],
    'starting at the success completion': ['2026-12-26T00:43:09Z', '2026-12-26T00:44:00Z'],
  };
  for (const [label, [startedAt, completedAt]] of Object.entries(windows)) {
    const selected = select([...baseChecks(), mkCheck(200, 'test', startedAt, completedAt, 'skipped')]);
    assert.deepEqual(selected?.map(c => c.id), [100, 101, 102, 103], label);
  }
});

test('a skipped run that overlaps or equals a later success retry does not block the retry', () => {
  // Before #896 colliding windows failed the check closed (equal or overlapping intervals have no defensible
  // supersession). With the skipped run a non-attempt, the retry is the only attempt and is the one selected.
  const windows = {
    overlapping: ['2026-12-27T18:50:30Z', '2026-12-27T18:52:00Z'],
    'starting at the skipped completion': ['2026-12-27T18:51:00Z', '2026-12-27T18:52:00Z'],
    'identical to the skipped window': ['2026-12-27T18:50:00Z', '2026-12-27T18:51:00Z'],
  };
  for (const [label, [startedAt, completedAt]] of Object.entries(windows)) {
    const selected = select([
      ...baseChecks().slice(1),
      mkCheck(200, 'test', '2026-12-27T18:50:00Z', '2026-12-27T18:51:00Z', 'skipped'),
      mkCheck(201, 'test', startedAt, completedAt, 'success'),
    ]);
    assert.ok(Array.isArray(selected), label);
    assert.equal(selected.find(c => c.name === 'test').id, 201, label);
  }
});

test('overlapping or equal windows between non-skipped runs still fail closed', () => {
  // The #896 exemption covers skipped runs only: two real attempts with colliding windows have no defensible
  // supersession without run lineage, whatever their conclusions.
  for (const first of ['success', 'failure', 'cancelled']) {
    for (const retryStart of ['2026-12-27T18:50:00Z', '2026-12-27T18:50:30Z', '2026-12-27T18:51:00Z']) {
      const runs = [
        ...baseChecks().slice(1),
        mkCheck(200, 'test', '2026-12-27T18:50:00Z', '2026-12-27T18:51:00Z', first),
        mkCheck(201, 'test', retryStart, '2026-12-27T18:52:00Z', 'success'),
      ];
      assert.equal(select(runs), null, `${first} then success retry starting ${retryStart}`);
    }
  }
});

test('a required check whose only run is skipped still fails closed, whichever check it is', () => {
  // Ignoring a skipped run must never turn "no executed attempt" into a pass.
  for (const name of COUNCIL_REQUIRED_CHECKS) {
    const runs = [
      ...baseChecks().filter(c => c.name !== name),
      mkCheck(200, name, '2026-12-27T18:52:00Z', '2026-12-27T18:52:30Z', 'skipped'),
    ];
    assert.equal(select(runs), null, name);
  }
});

test('a later failure after a skipped run still fails closed', () => {
  // success -> skipped -> non-success: the skipped run is dropped, so the later real attempt decides.
  for (const conclusion of ['failure', 'cancelled', 'timed_out', 'neutral', 'stale', 'action_required', 'startup_failure']) {
    const runs = [
      ...baseChecks(),
      mkCheck(200, 'test', '2026-12-27T18:52:00Z', '2026-12-27T18:52:30Z', 'skipped'),
      mkCheck(300, 'test', '2026-12-27T18:55:00Z', '2026-12-27T18:55:30Z', conclusion),
    ];
    assert.equal(select(runs), null, conclusion);
  }
});

test('a trailing skipped run cannot rescue an earlier failure or resurrect an older success', () => {
  // success -> failure -> skipped: the failure is the latest real attempt, so dropping the skipped run fails closed.
  const runs = [
    ...baseChecks(),
    mkCheck(300, 'test', '2026-12-27T18:50:00Z', '2026-12-27T18:50:30Z', 'failure'),
    mkCheck(200, 'test', '2026-12-27T18:52:00Z', '2026-12-27T18:52:30Z', 'skipped'),
  ];
  assert.equal(select(runs), null);
});

test('a skipped run is still identity-checked: foreign or missing app, unfinished or wrong head fails closed', () => {
  // The skip clause follows the identity checks, so an ignored run cannot smuggle in a foreign or unfinished check.
  const overrides = [{ app: { id: 1 } }, { app: null }, { status: 'in_progress' }, { head_sha: '0'.repeat(40) }];
  for (const override of overrides) {
    const runs = [
      ...baseChecks(),
      mkCheck(400, 'test', '2026-12-27T18:52:00Z', '2026-12-27T18:52:30Z', 'skipped', override),
    ];
    assert.equal(select(runs), null, JSON.stringify(override));
  }
});
