import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const cli = new URL('../scripts/relay-run-timing.mjs', import.meta.url);
const slot = '2026-12-04T12:12:00Z';
const fixture = (started, resultPatch = {}) => ({
  last_run: { id: 'test-run', scheduled_for: slot, started_at: started, completed_at: '2026-12-04T12:22:00Z', recorded_status: 'completed' },
  latest_result: { run_id: 'test-run', scheduled_for: slot, created_at: '2026-12-04T12:21:00Z', content_text: 'DIAGNOSTIC_PASS. Do not copy private text.', ...resultPatch },
});
const cliOutput = input => execFileSync(process.execPath, [decodeURIComponent(cli.pathname)], { input: JSON.stringify(input), encoding: 'utf8' });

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
