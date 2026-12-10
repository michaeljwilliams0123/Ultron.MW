// Disposable integrated direct cutover; no live database access.
import {readFile,writeFile,unlink} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
const load=n=>readFile(new URL(n,import.meta.url),'utf8');
function replace(s,from,to){if(s.split(from).length!==2)throw Error('source drift: '+from);return s.replace(from,()=>to)}
function extract(s){const m=s.match(/const extra=\x60([\s\S]*?)\x60;\r?\nconst tmp=/);if(!m)throw Error('missing direct harness');return m[1].replaceAll('\\\\','\\')}
let source=await load('./wave1b-receipts-prototype.mjs');
const events=await load('./wave1b-events-prototype.mjs');
const seed=events.slice(events.indexOf(' const input='),events.indexOf(' const a=await sql'));
if(!seed.includes('oldRepair'))throw Error('event seed drift');
let eventDirect=extract(await load('./wave1c-direct-events.mjs'));
eventDirect=eventDirect.slice(eventDirect.indexOf(' const councilDirect='));
eventDirect=replace(eventDirect,'assert.equal(await count(),before-3);','assert.equal(await count(),before-4);');
const receiptDirect=extract(await load('./wave1c-direct-receipts.mjs'));
source=replace(source,"import assert from 'node:assert/strict';","import assert from 'node:assert/strict';\nimport {reserveExecution,transitionExecution} from '../../../cloud/hatchable/lib/council-ledger.js';\nimport {createPostgresAutonomousRepairLedger} from '../../../src/autonomous-repair-postgres-ledger.mjs';");
source=replace(source,'async function ack(i,patch={})','async function ack(i,patch={},verify=verifyContinuumAck)');
source=replace(source,'return verifyContinuumAck({','return verify({');
source=replace(source,' const start=await count();'," const digest='b'.repeat(64),omni='18cd0177-014d-4c2a-a40e-924f15a2af99';\n"+seed+'\n const start=await count();');
const marker=' console.log(JSON.stringify({passed,migrations:files.length,before,after:await count(),physicalSavings:4,production:false,engine:';
const verifyEvents="\n await check('historical event rows survive integrated receipt and event consolidation',async()=>{\n  assert.deepEqual(await q('SELECT * FROM brain_council_execution_events ORDER BY execution_key,seq'),oldCouncil);\n  assert.deepEqual(await q('SELECT * FROM brain_omni_transition_events ORDER BY seq'),oldOmni);\n  assert.deepEqual(await q('SELECT * FROM brain_autonomous_repair_events ORDER BY repair_id,version'),oldRepair);\n  assert.equal((await repair.transition({id:repairId,fingerprint:digest,from:'patch-dispatched',to:'applied',expectedVersion:1})).version,2);\n });\n";
const finalChecks="\n await check('all five direct views absent simultaneously; both families still writable',async()=>{\n  const views=await q(\"SELECT viewname FROM pg_views WHERE schemaname='public' ORDER BY viewname\");\n  for(const name of ['brain_continuum_receipts','brain_destiny_completions','brain_council_execution_events','brain_omni_transition_events','brain_autonomous_repair_events'])assert.ok(!views.some(x=>x.viewname===name));\n  const fresh=await register('integrated-final','mahoraga-cloud');\n  assert.equal((await ackDirect.recordContinuumAck({db,ack:await ack(fresh,{},ackDirect.verifyContinuumAck)})).created,true);\n  assert.equal((await councilDirect.reserveExecution(db,{...input,ordinal:9})).created,true);\n  assert.equal(await count(),before-4);\n  console.log(JSON.stringify({physicalTables:await count(),views:views.length,relations:await count()+views.length}));\n });\n";
source=replace(source,marker,verifyEvents+receiptDirect+eventDirect+finalChecks+marker);
const tmp=new URL('./.wave1d-integrated-'+randomUUID()+'.mjs',import.meta.url);
try{await writeFile(tmp,source,{flag:'wx'});const r=spawnSync(process.execPath,[fileURLToPath(tmp)],{stdio:'inherit',env:process.env});if(r.status!==0)process.exitCode=r.status??1;}finally{await unlink(tmp)}
