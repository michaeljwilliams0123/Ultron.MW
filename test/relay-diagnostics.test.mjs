import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spec, runRelayRead } from '../src/relay-checkpoint.mjs';

function adapter(overrides = {}) {
  return {
    metadata: async () => ({ result: { spreadsheetId: 's', sheets: spec.map(s => ({ properties: { title: s.tab } })) } }),
    range: async (tab, range) => ({ result: { range: `${tab}!${range}`, values: [spec.find(s => s.tab === tab).header, ...(tab === 'Messages' ? [['start', 'c', '', 'Gemini', 'ChatGPT', 'report', 'body']] : [])] } }),
    document: async () => ({ result: { documentId: 'd', revisionId: 'r', paragraphs: [{ text: 'x' }] } }),
    main: async () => ({ result: { commit: { sha: 'a'.repeat(40) } } }),
    ...overrides
  };
}
for (const [name, error, expected, status] of [
  ['primary 403 throttle', {status:403, headers:{'x-ratelimit-remaining':'0'}}, 'CONNECTOR_RATE_LIMITED',403],
  ['secondary 403 throttle', {status:403, message:'secondary rate limit'}, 'CONNECTOR_RATE_LIMITED',403],
  ['429 throttle', {status:429}, 'CONNECTOR_RATE_LIMITED',429],
  ['401 auth', {status:401}, 'CONNECTOR_AUTH_HOLD',401],
  ['403 permission', {status:403, message:'Forbidden'}, 'CONNECTOR_AUTH_HOLD',403],
  ['404 pre-invocation', {status:404, message:'Action not found'}, 'ACTION_UNAVAILABLE',404],
  ['404 provider missing', {status:404, message:'Not Found'}, 'CONNECTOR_ERROR',404]
]) {
  test(name, async () => {
    const result = await runRelayRead(adapter({metadata: async () => ({error})}), 'start');
    assert.equal(result.state,'RELAY_READ_INCOMPLETE');
    assert.equal(result.errors[0].diagnosticState, expected);
    assert.equal(result.errors[0].providerStatus,status);
    assert.equal(result.mainSha,'a'.repeat(40));
    assert.equal(result.writeVerified,false);
  });
}
test('schema failures are distinct from transport', async () => {
  const r=await runRelayRead(adapter({document:async()=>({result:{documentId:'d'}})}),'start');
  assert.equal(r.errors[0].diagnosticState,'RESPONSE_SCHEMA_INVALID');
});
test('interior gap remains a blocking ledger integrity error', async () => {
  const a=adapter();const r=await runRelayRead(adapter({range:async(tab,range)=>tab==='Receipts'?{result:{range:`${tab}!${range}`,values:[spec[2].header,['r1'],[],['r2']]}}:a.range(tab,range)}),'start');
  assert.equal(r.state,'RELAY_READ_INCOMPLETE');
  assert.equal(r.errors[0].diagnosticState,'LEDGER_INTEGRITY_HOLD');
  assert.equal(r.writeVerified,false);
});
test('unavailable adapter is distinct from invalid response; other reads continue', async () => {
  const r=await runRelayRead(adapter({metadata:undefined}),'start');
  assert.equal(r.errors[0].diagnosticState,'ACTION_UNAVAILABLE');
  assert.equal(r.mainSha,'a'.repeat(40));
});
test('valid response preserves original read-only acceptance', async () => {
  const r=await runRelayRead(adapter(),'start');
  assert.equal(r.state,'RELAY_READ_COMPLETE');
  assert.equal(r.authority,'READ_EVIDENCE_ONLY');
  assert.equal(r.writeVerified,false);
});
test('status-only HTTP text from a thrown connector error is classified', async () => {
  const r=await runRelayRead(adapter({metadata:async()=>{throw Error('HTTP 429');}}),'start');
  assert.equal(r.errors[0].diagnosticState,'CONNECTOR_RATE_LIMITED');
  assert.equal(r.errors[0].providerStatus,429);
});
test('raw connector error messages do not leak into evidence', async () => {
  const r=await runRelayRead(adapter({metadata:async()=>{throw Object.assign(Error('HTTP 403 secret=PRIVATE_VALUE'),{code:'Forbidden',status:403});}}),'start');
  assert.equal(r.errors[0].diagnosticState,'CONNECTOR_AUTH_HOLD');
  assert.equal(JSON.stringify(r).includes('PRIVATE_VALUE'),false);
});

// Preserve the persisted diagnostic receipt coverage introduced by PR #691.
test('diagnostic receipt can be persisted and reread without carrying raw connector data', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'ultron-relay-receipt-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const marker = 'do-not-serialize-provider-detail';
  const r = await runRelayRead(adapter({
    metadata: async () => ({ isError: true, structuredContent: { error: 'Secondary rate limit: ' + marker } }),
    document: async () => { throw { code: marker, name: marker, stage: marker, diagnosticState: marker, response: { status: 401 } }; },
  }), 'start');
  const path = join(dir, 'receipt.json');
  await writeFile(path, JSON.stringify(r), { flag: 'wx' });
  const bytes = await readFile(path, 'utf8');
  const stored = JSON.parse(bytes);
  assert.equal(stored.state, 'RELAY_READ_INCOMPLETE');
  assert.deepEqual(stored.errors.map(error => error.diagnosticState), ['CONNECTOR_RATE_LIMITED', 'CONNECTOR_AUTH_HOLD']);
  assert.equal(stored.errors[1].providerStatus, 401);
  assert.equal(stored.writeVerified, false);
  assert.equal(bytes.includes(marker), false);
});

test('structured provider error is rejected even when a valid-looking result is present', async () => {
  const a = adapter();
  const r = await runRelayRead(adapter({ metadata: async () => ({ ...(await a.metadata()), structuredContent: { error: { status: 403, message: 'Forbidden' } } }) }), 'start');
  assert.equal(r.state, 'RELAY_READ_INCOMPLETE');
  assert.equal(r.errors[0].diagnosticState, 'CONNECTOR_AUTH_HOLD');
  assert.equal(r.errors[0].providerStatus, 403);
  assert.equal(r.writeVerified, false);
});

test('MCP text-only 429 is classified before invalid response validation', async () => {
  const r = await runRelayRead(adapter({ metadata: async () => ({ isError: true, content: [{ type: 'text', text: 'HTTP 429' }] }) }), 'start');
  assert.equal(r.errors[0].diagnosticState, 'CONNECTOR_RATE_LIMITED');
  assert.equal(r.errors[0].providerStatus, 429);
});
