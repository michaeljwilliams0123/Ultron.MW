// Throwaway database experiment. Never connects to a deployed database.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {createHash} from 'node:crypto';
import {createPostgresAutonomousRepairLedger} from '../../../src/autonomous-repair-postgres-ledger.mjs';
import {createHatchableReadbackReporter} from '../../../cloud/hatchable/lib/readback-oracle-reporter.js';
import {canonicalJson} from '../../../cloud/hatchable/lib/canonical-json.js';
const {PGlite}=createRequire(process.env.ULTRON_DEPENDENCY_ROOT+'/package.json')('@electric-sql/pglite');
const db=new PGlite();
let passed=0;
async function check(name,fn){await fn();passed++;console.log('PASS',name)}
const migration=async name=>db.exec(await readFile(new URL('../../../cloud/hatchable/migrations/'+name,import.meta.url),'utf8'));
const prototype=await readFile(new URL('./wave1-prototype.sql',import.meta.url),'utf8');
const repair=createPostgresAutonomousRepairLedger({db});
const oracle=createHatchableReadbackReporter(db);
const fingerprint='a'.repeat(64);
const id='repair-test-001';
const mkEvent=(attemptId,reason='matched')=>{
 const unsigned={schema:'ultron.readback-oracle.v1',attemptId,checks:[{checkType:'database_readback',expectedDigest:'b'.repeat(64),targetDigest:'c'.repeat(64),ok:reason==='matched',reason,tier:'provider-state'}],status:reason==='matched'?'verified-external':'not-verified',verifiedAt:'2026-12-09T00:00:00.000Z'};
 return {...unsigned,evidenceDigest:createHash('sha256').update(canonicalJson(unsigned)).digest('hex')};
};
const q=async(sql,args)=> (await db.query(sql,args)).rows;
const count=async()=>Number((await q("SELECT count(*) AS n FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind='r'"))[0].n);
try{
 await migration('0038_readback_oracle_events.sql');await migration('0039_autonomous_repair_checkpoints.sql');
 await check('actual migrations and original adapters',async()=>{
  await repair.claim({id,fingerprint,baseSha:'d'.repeat(40),schema:'ultron.autonomous-repair.v1',maxAttempts:3});
  const row=await repair.transition({id,fingerprint,from:'ready',to:'patch-dispatched',expectedVersion:0,changes:{attempt:1,manifest:{files:[]},patchDigest:'e'.repeat(64)}});
  assert.equal(row.version,1);await oracle.write(mkEvent('oracle-test-001'));
 });
 const before=await count();
 const events=await q('SELECT * FROM brain_autonomous_repair_events ORDER BY repair_id,version');
 const observed=await q('SELECT * FROM brain_readback_oracle_events ORDER BY attempt_id');
 await check('transactional rollback restores original physical schema and evidence',async()=>{
  await db.exec('BEGIN');try{await db.exec(prototype);assert.equal(await count(),before-1);}finally{await db.exec('ROLLBACK')}
  assert.equal(await count(),before);assert.deepEqual(await q('SELECT * FROM brain_autonomous_repair_events'),events);
 });
 await check('one physical table removed, both legacy names retained',async()=>{
  await db.exec('BEGIN');await db.exec(prototype);await db.exec('COMMIT');
  assert.equal(await count(),before-1);assert.equal((await q("SELECT table_type FROM information_schema.tables WHERE table_name='brain_autonomous_repair_events'"))[0].table_type,'VIEW');
 });
 await check('historical values and timestamp preserved',async()=>{
  assert.deepEqual(await q('SELECT * FROM brain_autonomous_repair_events'),events);
  assert.deepEqual(await q('SELECT attempt_id,evidence_digest,status,event,recorded_at FROM brain_readback_oracle_events WHERE attempt_id IS NOT NULL'),observed);
 });
 await check('old oracle adapter exact replay and conflict',async()=>{
  assert.deepEqual(await oracle.read('oracle-test-001'),mkEvent('oracle-test-001'));
  await oracle.write(mkEvent('oracle-test-001'));
  await assert.rejects(oracle.write(mkEvent('oracle-test-001','mismatch')),/oracle-receipt-conflict/);
  await oracle.write(mkEvent('oracle-test-002'));
  assert.equal((await q('SELECT count(*) AS n FROM brain_readback_oracle_events WHERE attempt_id IS NOT NULL'))[0].n,2);
 });
 await check('old repair CTE writes through compatibility view',async()=>{
  const result=await repair.transition({id,fingerprint,from:'patch-dispatched',to:'applied',expectedVersion:1});
  assert.equal(result.version,2);
  assert.equal(await repair.transition({id,fingerprint,from:'patch-dispatched',to:'applied',expectedVersion:1}),null);
  assert.equal((await q('SELECT count(*) AS n FROM brain_autonomous_repair_events'))[0].n,2);
 });
 await check('repair duplicate sequence denied',async()=>{
  await assert.rejects(db.query("INSERT INTO brain_autonomous_repair_events(repair_id,version,from_phase,to_phase) VALUES($1,2,'ready','applied')",[id]),/unique|duplicate/i);
 });
 await check('repair FK and non-null constraints preserved',async()=>{
  await assert.rejects(db.query("INSERT INTO brain_autonomous_repair_events(repair_id,version,from_phase,to_phase) VALUES('missing-repair',1,'ready','applied')"),/foreign key/i);
  await assert.rejects(db.query("INSERT INTO brain_autonomous_repair_events(repair_id,version,from_phase,to_phase) VALUES($1,3,NULL,'applied')",[id]),/check constraint/i);
 });
 await check('cross-stream and malformed evidence denied',async()=>{
  await assert.rejects(db.query("INSERT INTO brain_readback_oracle_events(repair_id,version,from_phase,to_phase,attempt_id) VALUES($1,3,'ready','applied','mixed-record')",[id]),/check constraint/i);
  await assert.rejects(db.query("INSERT INTO brain_readback_oracle_events(attempt_id,evidence_digest,status,event) VALUES('bad-oracle', $1,'verified-external','{}')",['f'.repeat(64)]),/check constraint/i);
 });
 await check('both event streams are immutable, including truncate',async()=>{
  await assert.rejects(db.query("UPDATE brain_autonomous_repair_events SET to_phase='complete' WHERE repair_id=$1",[id]),/immutable/i);
  await assert.rejects(db.query("DELETE FROM brain_readback_oracle_events WHERE attempt_id='oracle-test-001'"),/immutable/i);
  await assert.rejects(db.exec('TRUNCATE brain_readback_oracle_events'),/immutable/i);
 });
 await check('direct adapter path can avoid a compatibility view',async()=>{
  await db.exec('BEGIN');try{
   await db.exec('DROP VIEW brain_autonomous_repair_events');
   const adapter= createPostgresAutonomousRepairLedger({db:{query:(sql,params)=>db.query(sql.replace('INSERT INTO brain_autonomous_repair_events','INSERT INTO brain_readback_oracle_events'),params)}});
   const result=await adapter.transition({id,fingerprint,from:'applied',to:'verifying',expectedVersion:2});
   assert.equal(result.version,3);assert.equal(await count(),before-1);
   assert.equal((await q('SELECT count(*) AS n FROM brain_readback_oracle_events WHERE repair_id=$1',[id]))[0].n,3);
  }finally{await db.exec('ROLLBACK')}
 });
 console.log(JSON.stringify({passed,physicalBefore:before,physicalAfter:await count(),runtime:'PGlite scratch',production:false}));
}finally{await db.close()}
