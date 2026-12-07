import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const workflow = new URL('../.github/workflows/release-authorize.yml', import.meta.url);
const deny = { ok: false, decision: 'denied', reason: 'runtime-stop-or-owner-credential-denied' };
const authorize = { ok: true, decision: 'authorized', mode: 'authorize', receiptId: 88 };
const decisionOnly = { ok: true, decision: 'authorized', mode: 'decision-only' };

for (const [name, mode, status, body, expectedOutcome, expectedExit] of [
  ['denied', 'auto', 403, deny, 'denied', 1],
  ['owner required', 'auto', 202, { decision: 'human-required' }, 'human-required', 1],
  ['provider unavailable', 'auto', 503, deny, 'unverified', 1],
  ['non-JSON response', 'auto', 200, null, 'unverified', 1],
  ['null JSON response', 'auto', 200, 'null', 'unverified', 1],
  ['authorized', 'auto', 200, authorize, 'receipt-authorized', 0],
  ['explicit authorize', 'authorize', 200, authorize, 'receipt-authorized', 0],
  ['no receipt', 'auto', 200, { ...authorize, receiptId: 0 }, 'unverified', 1],
  ['false confirmation', 'auto', 200, { ...authorize, ok: false }, 'unverified', 1],
  ['receipt contradicts status', 'auto', 403, authorize, 'unverified', 1],
  ['unexpected authorize in decision-only', 'decision-only', 200, authorize, 'unverified', 1],
  ['explicit decision-only', 'decision-only', 200, decisionOnly, 'eligible-no-receipt', 0],
  ['auto falls back to decision-only', 'auto', 200, decisionOnly, 'eligible-no-receipt', 1],
]) {
  test(name + ' reports the outcome of an isolated provider POST', async t => {
    const dir = await mkdtemp(join(tmpdir(), 'release-workflow-'));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const journal = join(dir, 'requests.ndjson');
    const source = (await readFile(workflow, 'utf8')).match(/<<'NODE'\n([\s\S]*?)\n\s+NODE/)[1];
    const harness = `
      import { appendFile } from 'node:fs/promises';
      const fixture = JSON.parse(process.env.FIXTURE);
      globalThis.fetch = async (url, init) => {
        if (new URL(url).origin === 'https://oidc.sandbox.invalid') {
          return Response.json({value:'sandbox-token'});
        }
        if (url !== 'https://ultron-mw-cloud.hatchable.site/api/brain/deployment-release-authorize' ||
            init.method !== 'POST' || init.headers.Authorization !== 'Bearer sandbox-token') {
          throw Error('unexpected sandbox request');
        }
        await appendFile(process.env.JOURNAL, init.body + '\\n');
        return new Response(fixture.body === null ? 'unparseable' : fixture.body === 'null' ? 'null' :
          JSON.stringify(fixture.body), {status: fixture.status});
      };
    `;
    const child = spawnSync(process.execPath, ['--input-type=module'], {
      input: harness + source,
      encoding: 'utf8',
      env: { POLICY_MODE: mode, FIXTURE: JSON.stringify({ status, body }), JOURNAL: journal,
        ACTIONS_ID_TOKEN_REQUEST_URL: 'https://oidc.sandbox.invalid/token',
        ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'sandbox-oidc' }
    });
    assert.deepEqual((await readFile(journal, 'utf8')).trim().split('\n').map(JSON.parse), [{ mode }]);
    const record = JSON.parse(child.stdout.trim());
    assert.equal(child.status, expectedExit, child.stderr || child.stdout);
    assert.equal(record.outcome, expectedOutcome);
    assert.equal(record.receiptId, expectedOutcome === 'receipt-authorized' ? 88 : undefined);
  });
}
