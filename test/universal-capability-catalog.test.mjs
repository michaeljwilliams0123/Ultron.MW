import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import * as registry from '../cloud/hatchable/lib/mcp-capability-registry.js';
import {normalizeUniversalCloudCommand} from '../cloud/hatchable/lib/universal-cloud-routing.js';
const coreSource=await readFile(new URL('../cloud/hatchable/lib/brain-core.js',import.meta.url),'utf8');
const core=await import('data:text/javascript;base64,'+Buffer.from(coreSource.replace(/^import\s+[\s\S]*?from 'lib\/[^']+';\s*/gm,'')).toString('base64'));
const body={provider:'hatchable',mode:'submit',estimatedCostCents:0,request:{
 key:'universal-test-001',kind:'decision',body:'test only',expectedProfileVersion:16,expectedStopVersion:9
}};
test('catalog covers all operations and scheduler objectives without granting authority',()=>{
 const c=registry.buildUniversalCatalog(core.CAPABILITIES);
 assert.equal(c.length,27);
 assert.equal(new Set(c.map(x=>x.operation)).size,27);
 assert.ok(c.every(x=>x.executionAuthorized===false));
 assert.equal(c.find(x=>x.operation==='github.issue.write').admission,registry.MCP_CAPABILITIES.find(x=>x.operation==='github.issue.write').admission);
 assert.equal(c.find(x=>x.operation==='repo.ci').admission,'evidence.read');
 assert.equal(c.find(x=>x.operation==='cloud.note.create').family,'remember');
 assert.equal(c.find(x=>x.operation==='cloud.note.create').ownerGateway,'/api/brain/universal-cloud');
 assert.ok(Object.isFrozen(c)&&c.every(Object.isFrozen));
});
test('new or duplicated operations require explicit classification',()=>{
 assert.throws(()=>registry.buildUniversalCatalog([...core.CAPABILITIES,{id:'unknown',effect:'read'}]));
 assert.throws(()=>registry.buildUniversalCatalog([...core.CAPABILITIES,core.CAPABILITIES[0]]));
});
test('exact owner-native note is routed without external signature substitution',()=>{
 const r=normalizeUniversalCloudCommand(body);
 assert.equal(r.ok,true);
 assert.equal(r.operation,'cloud.note.create');
 assert.equal(r.provider,'hatchable');
 assert.equal(r.mode,'submit');
 assert.deepEqual(r.request,body.request);
});
test('native route rejects extra fields, unknown cost, unsupported modes and malformed keys',()=>{
 for(const b of [
 {...body,verified:true},{...body,estimatedCostCents:1},{...body,estimatedCostCents:undefined},
 {...body,mode:'prepare'},{...body,mode:'reconcile'},{...body,envelope:{payload:'x',signature:'a'.repeat(86)}},
 {...body,request:{...body.request,operation:'github.issue.write'}},
 {...body,request:{...body.request,key:'x'}},{...body,request:{...body.request,expectedStopVersion:0}},
 ]) assert.equal(normalizeUniversalCloudCommand(b).ok,false);
});
test('native route respects adapter disable and operation allowlist',()=>{
 assert.equal(normalizeUniversalCloudCommand(body,{adapterConfigRaw:{hatchable:{enabled:false}}}).ok,false);
 assert.equal(normalizeUniversalCloudCommand(body,{adapterConfigRaw:{hatchable:{allowedOperations:['github.issue.write']}}}).ok,false);
});
test('existing external routes retain mandatory signed grant',()=>{
 for(const provider of ['gitlab','graph']) assert.equal(normalizeUniversalCloudCommand({...body,provider}).ok,false);
});

test('actual universal HTTP handler executes native SQL; replay and stale/foreign requests are held',async()=>{
 const {PGlite}=await import('@electric-sql/pglite');
 const db=new PGlite();
 try{
  for(const name of ['0001_tasks.sql','0002_events.sql','0003_native_commands.sql','0008_admin_grants.sql','0010_runtime_stop.sql','0016_owner_autonomy_profile.sql','0019_cloud_actions.sql'])
   await db.exec(await readFile(new URL('../cloud/hatchable/migrations/'+name,import.meta.url),'utf8'));
  await db.exec("UPDATE brain_owner_autonomy_profile SET preset='release',version=16,allowed_operations=allowed_operations || '[\"cloud.note.create\"]'::jsonb WHERE id=1; UPDATE brain_runtime_control SET version=9 WHERE id=1");
  const native=await import('../cloud/hatchable/lib/cloud-native-action.js');
  const routing=await import('../cloud/hatchable/lib/universal-cloud-routing.js');
  const {notifyOwner}=await import('../cloud/hatchable/lib/owner-live-events.js');
  // Adapt only platform imports; the production handler, routing, writer and DB are real.
  const h=await readFile(new URL('../cloud/hatchable/api/brain/universal-cloud.js',import.meta.url),'utf8');
  const code=h.replace(/^import .*?;$/gm,'');
  const rejected=()=>{throw Error('unexpected external provider dispatch');};
  const handler=(new Function('db','config','api','events','normalizeUniversalCloudCommand','gitlabBranchWrite','graphWrite','executeCloudNote','cloudNoteHttpStatus','notifyOwner',
    code.replaceAll('export const ','const ').replace('export default async function','return async function')))(db,{get:async()=>null},{},null,routing.normalizeUniversalCloudCommand,rejected,rejected,native.executeCloudNote,native.cloudNoteHttpStatus,notifyOwner);
  async function call(body,handle='michaeljwilliams0123',origin='https://ultron-mw-cloud.hatchable.site'){
   let status=200,payload;
   const res={setHeader(){},status(n){status=n;return this;},json(value){payload=value;}};
   await handler({method:'POST',member:{handle},headers:{origin},body},res);
   return {status,payload};
  }
  const first=await call(body);
  assert.equal(first.status,201);
  const replay=await call(body);
  assert.equal(replay.status,200);
  assert.equal(replay.payload.receiptId,first.payload.receiptId);
  assert.equal((await call({...body,request:{...body.request,body:'changed'}})).status,409);
  assert.equal((await call({...body,request:{...body.request,key:'universal-stale-001',expectedStopVersion:8}})).status,403);
  assert.equal((await call(body,'other-admin')).status,403);
  assert.equal((await call(body,'michaeljwilliams0123','https://example.invalid')).status,403);
  await db.exec('UPDATE brain_runtime_control SET paused=TRUE WHERE id=1');
  assert.equal((await call({...body,request:{...body.request,key:'universal-paused-001'}})).status,403);
  assert.equal((await db.query("SELECT count(*)::int AS n FROM brain_notes WHERE action_key IS NOT NULL")).rows[0].n,1);
  assert.equal((await db.query("SELECT count(*)::int AS n FROM brain_events WHERE event_type='cloud-action-observed'")).rows[0].n,1);
 }finally{await db.close();}
});
