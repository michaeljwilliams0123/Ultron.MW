import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const cli = new URL('../scripts/relay-run-timing.mjs', import.meta.url);
const slot = '2026-12-04T12:12:00Z';
const fixture = (started, resultPatch = {}) => ({
  last_run: { id: 'test-run', scheduled_for: slot, started_at: started, completed_at: '2026-12-04T12:22:00Z', recorded_status: 'completed' },
  latest_result: { run_id: 'test-run', scheduled_for: slot, created_at: '2026-12-04T12:21:00Z', completed_at: '2026-12-04T12:22:00Z', content_text: 'DIAGNOSTIC_PASS. Do not copy private text.', ...resultPatch },
});
const cliOutput = input => execFileSync(process.execPath, [fileURLToPath(cli)], { input: JSON.stringify(input), encoding: 'utf8' });

test('writes and rereads a sandbox receipt without mistaking early output for an on-time run', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'relay-timing-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const out = join(dir, 'receipt.json');
  await writeFile(out, cliOutput(fixture('2026-12-04T11:56:11.894Z')), { flag: 'wx' });
  const raw = await readFile(out, 'utf8');
  const receipt = JSON.parse(raw);
  assert.equal(receipt.timing, 'early');
  assert.equal(receipt.startOffsetMs, -948106);
  assert.equal(receipt.result, 'matched');
  assert.equal(receipt.triggerVerified, false);
  assert.equal(receipt.toolCallsVerified, false);
  assert.doesNotMatch(raw, /Do not copy/);
});
test('a late start and a matching completion are separate facts', () => {
  const receipt = JSON.parse(cliOutput(fixture('2026-12-04T07:18:51.234-05:00')));
  assert.equal(receipt.startOffsetMs, 411234);
  assert.equal(receipt.timing, 'late');
  assert.equal(receipt.result, 'matched');
});
test('rejects stale same-ID results, wrong slots and wrong run IDs', () => {
  for (const change of [
    { created_at: '2026-12-04T12:11:00Z' },
    { scheduled_for: '2026-12-04T13:12:00Z' },
    { run_id: 'other-run' },
  ]) assert.equal(JSON.parse(cliOutput(fixture(slot, change))).result, 'unattributed');
});
test('missing or invalid UTC timestamps are unknown, not on time', () => {
  for (const start of [null, '2026-12-04T12:12:00', '2026-02-30T12:12:00Z']) {
    const r = JSON.parse(cliOutput(fixture(start)));
    assert.equal(r.startOffsetMs, null);
    assert.equal(r.timing, 'unknown');
    assert.equal(r.result, 'unattributed');
  }
});
test('a stable receipt separates dispatch offset from duration and retries', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'relay-attempt-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const run = fixture('2026-12-04T12:20:00Z');
  run.last_run.id = run.latest_result.run_id = 'private-run-id';
  const path = join(dir, 'receipt.json');
  await writeFile(path, cliOutput(run), { flag: 'wx' });
  const raw = await readFile(path, 'utf8');
  const first = JSON.parse(raw);
  assert.equal(first.slotUtc, '2026-12-04T12:12:00.000Z');
  assert.equal(first.startOffsetMs, 480000);
  assert.equal(first.runDurationMs, 120000);
  assert.match(first.attemptDigest, /^[a-f0-9]{64}$/);
  assert.doesNotMatch(raw, /private-run-id/);

  const equivalent = structuredClone(run);
  equivalent.last_run.started_at = '2026-12-04T07:20:00-05:00';
  assert.equal(JSON.parse(cliOutput(equivalent)).attemptDigest, first.attemptDigest);

  run.last_run.started_at = '2026-12-04T12:21:30Z';
  const retry = JSON.parse(cliOutput(run));
  assert.equal(retry.slotUtc, first.slotUtc);
  assert.notEqual(retry.attemptDigest, first.attemptDigest);
  assert.equal(retry.result, 'unattributed');
});
test('a finish before start has no duration or trusted result', () => {
  const input = fixture(slot);
  input.last_run.completed_at = '2026-12-04T12:00:00Z';
  const receipt = JSON.parse(cliOutput(input));
  assert.equal(receipt.runDurationMs, null);
  assert.equal(receipt.result, 'unattributed');
});

test('persisted receipt refuses mismatched or noncompleted run metadata', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'relay-completion-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const good = fixture(slot);
  good.latest_result.completed_at = '2026-12-04T07:22:00-05:00';
  const failed = fixture(slot);
  failed.last_run.recorded_status = 'failed';
  const running = fixture(slot);
  running.last_run.recorded_status = 'in_progress';
  const stale = fixture(slot, { completed_at: '2026-12-04T12:21:59Z' });
  const missing = fixture(slot, { completed_at: null });
  const cases = [good, failed, running, stale, missing];
  const out = join(dir, 'completion.ndjson');
  await writeFile(out, cases.map(cliOutput).join(''), { flag: 'wx' });
  const receipts = (await readFile(out, 'utf8')).trimEnd().split('\n').map(JSON.parse);
  assert.deepEqual(receipts.map(r => r.result),
    ['matched', 'unattributed', 'unattributed', 'unattributed', 'unattributed']);
  assert.ok(receipts.every(r => r.toolCallsVerified === false && r.triggerVerified === false));
});
