// Disposable research harness. No deployed database connection.
import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {reserveExecution,transitionExecution} from '../../../cloud/hatchable/lib/council-ledger.js';
import {createPostgresAutonomousRepairLedger} from '../../../src/autonomous-repair-postgres-ledger.mjs';
const {PGlite}=createRequire(process.env.ULTRON_DEPENDENCY_ROOT+'/package.json')('@electric-sql/pglite');
const db=new PGlite();let passed=0;
const q=async(s,p)=>(await db.query(s,p)).rows;
const check=async(n,f)=>{await f();console.log('PASS',n);passed++};
const count=async()=>Number((await q("SELECT count(*) AS n FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind='r'"))[0].n);
const sql=async n=>readFile(new URL(n,import.meta.url),'utf8');
const sha='a'.repeat(40),digest='b'.repeat(64),omni='18cd0177-014d-4c2a-a40e-924f15a2af99';
const migrationRoot=new URL('../../../cloud/hatchable/migrations/',import.meta.url);
const full=process.argv.includes('--historical');
const files=full?(await readdir(migrationRoot)).filter(n=>/^\d{4}_.*\.sql$/.test(n)&&Number(n.slice(0,4))<=59).sort():['0008_admin_grants.sql','0028_council_execution_ledger.sql','0038_readback_oracle_events.sql','0039_autonomous_repair_checkpoints.sql','0049_omni_shadow_evidence.sql'];
try {
 for(const f of files){try{await db.exec(await readFile(new URL(f,migrationRoot),'utf8'))}catch(e){throw Error('migration '+f+': '+e.message)}}
 const before=await count();
 const input={role:'Builder',operation:'branch.create',caseDigest:digest,sourceSha:sha,authContext:{}};
 const reserved=await reserveExecution(db,input),key=reserved.record.key;
 await db.query("INSERT INTO brain_omni_shadow_events(id,nonce,payload,payload_sha256,repository,source_sha) VALUES($1,'prototype-nonce-001','{}',$2,'michaeljwilliams0123/Ultron.MW',$3)",[omni,digest,sha]);
 await db.query("UPDATE brain_omni_shadow_events SET current_state='PERSISTED' WHERE id=$1",[omni]);
 const oldCouncil=await q('SELECT * FROM brain_council_execution_events ORDER BY execution_key,seq');
 const oldOmni=await q('SELECT * FROM brain_omni_transition_events ORDER BY seq');
 const repair=createPostgresAutonomousRepairLedger({db});const repairId='repair-wave1b-001';
 await repair.claim({id:repairId,fingerprint:digest,baseSha:sha,schema:'ultron.autonomous-repair.v1',maxAttempts:3});
 await repair.transition({id:repairId,fingerprint:digest,from:'ready',to:'patch-dispatched',expectedVersion:0,changes:{attempt:1,manifest:{files:[]},patchDigest:digest}});
 const oldRepair=await q('SELECT * FROM brain_autonomous_repair_events ORDER BY repair_id,version');
 const a=await sql('./wave1-prototype.sql'),b=await sql('./wave1b-events-prototype.sql');
 await check('atomic combined rollback',async()=>{
  await db.exec('BEGIN');try{await db.exec(a);await db.exec(b);assert.equal(await count(),before-3)}finally{await db.exec('ROLLBACK')}
  assert.equal(await count(),before);assert.deepEqual(await q('SELECT * FROM brain_council_execution_events ORDER BY execution_key,seq'),oldCouncil);
 });
 await check('combined consolidation: three physical tables removed',async()=>{
  await db.exec('BEGIN');await db.exec(a);await db.exec(b);await db.exec('COMMIT');
  assert.equal(await count(),before-3);
 });
 await check('all historical rows and sequence values preserved',async()=>{
  assert.deepEqual(await q('SELECT * FROM brain_council_execution_events ORDER BY execution_key,seq'),oldCouncil);
  assert.deepEqual(await q('SELECT * FROM brain_omni_transition_events ORDER BY seq'),oldOmni);
  assert.deepEqual(await q('SELECT * FROM brain_autonomous_repair_events ORDER BY repair_id,version'),oldRepair);
 });
 await check('actual Council reservation replay and CAS transition',async()=>{
  assert.equal((await reserveExecution(db,input)).created,false);
  assert.equal((await transitionExecution(db,{key,from:'reserved',to:'dispatched'})).ok,true);
  assert.equal((await transitionExecution(db,{key,from:'reserved',to:'dispatched'})).ok,false);
  assert.equal((await q('SELECT count(*) AS n FROM brain_council_execution_events WHERE execution_key=$1',[key]))[0].n,2);
  const second=await reserveExecution(db,{...input,ordinal:1});assert.equal(second.created,true);
  assert.deepEqual((await q('SELECT detail FROM brain_council_execution_events WHERE execution_key=$1',[second.record.key]))[0].detail,{});
 });
 await check('actual Omni parent trigger and sequence continuation',async()=>{
  await db.query("UPDATE brain_omni_shadow_events SET current_state='FAILED_TERMINAL',reason='prototype-only' WHERE id=$1",[omni]);
  const rows=await q('SELECT * FROM brain_omni_transition_events ORDER BY seq');assert.equal(rows.length,2);
  assert.ok(BigInt(rows[1].seq)>BigInt(oldOmni[0].seq));assert.equal(rows[1].to_state,'FAILED_TERMINAL');
 });
 await check('repair CAS still works on combined anchor',async()=>{
  assert.equal((await repair.transition({id:repairId,fingerprint:digest,from:'patch-dispatched',to:'applied',expectedVersion:1})).version,2);
 });
 await check('duplicate council key and sequence denied',async()=>{
  await assert.rejects(db.query("INSERT INTO brain_council_execution_events(execution_key,seq,to_state) VALUES($1,1,'reserved')",[key]),/unique|duplicate/i);
 });
 await check('foreign key and null guards preserved',async()=>{
  await assert.rejects(db.query("INSERT INTO brain_council_execution_events(execution_key,seq,to_state) VALUES($1,1,'reserved')",['f'.repeat(64)]),/foreign key/i);
  await assert.rejects(db.query("INSERT INTO brain_council_execution_events(execution_key,seq,to_state) VALUES($1,5,NULL)",[key]),/check constraint/i);
  await assert.rejects(db.query("INSERT INTO brain_omni_transition_events(event_id,from_state,to_state) VALUES('00000000-0000-0000-0000-000000000000','x','y')"),/foreign key/i);
 });
 await check('mixed domain fields denied',async()=>{
  await assert.rejects(db.query("INSERT INTO brain_readback_oracle_events(council_execution_key,council_seq,council_to_state,council_detail,omni_seq) VALUES($1,9,'reserved','{}',123)",[key]),/check constraint/i);
 });
 await check('new event views immutable',async()=>{
  await assert.rejects(db.query("UPDATE brain_council_execution_events SET to_state='verified' WHERE execution_key=$1",[key]),/immutable/i);
  await assert.rejects(db.query("DELETE FROM brain_omni_transition_events WHERE event_id=$1",[omni]),/immutable/i);
  await assert.rejects(db.exec('TRUNCATE brain_readback_oracle_events'),/immutable/i);
 });
 console.log(JSON.stringify({passed,migrations:files.length,before,after:await count(),physicalSavings:3,production:false,engine:'PGlite'}));
}finally{await db.close()}
