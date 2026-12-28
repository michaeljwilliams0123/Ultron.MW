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
