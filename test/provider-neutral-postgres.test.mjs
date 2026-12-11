import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
import {createPostgresAdapter} from '../src/provider-neutral-postgres.mjs';
import {recoverMissedHours} from '../cloud/hatchable/lib/scheduler-recovery.js';
const ledger='ultron-authoritative-test';
const bind=driver=>createPostgresAdapter({driver,ledgerId:ledger,expectedLedgerId:ledger,cacheDisabled:true});
const migrationRoot=new URL('../cloud/hatchable/migrations/',import.meta.url);
const at=new Date('2026-12-10T22:00:00Z');
test('reject ambiguous ledger, cached authority reads, or absent driver before querying',()=>{
 const driver={query(){assert.fail('must not query');}};
 for(const options of [{ledgerId:'other'},{cacheDisabled:false},{driver:null},{expectedLedgerId:''}])
  assert.throws(()=>createPostgresAdapter({driver,ledgerId:ledger,expectedLedgerId:ledger,cacheDisabled:true,...options}),/postgres-adapter-invalid/);
});
test('does not retry a possibly committed write or switch driver on error',async()=>{
 let calls=0;const db=bind({query(){calls++;throw Object.assign(new Error('ambiguous outcome'),{code:'08006'});}});
 await assert.rejects(db.query('INSERT INTO t VALUES ($1)',[1]),/postgres-adapter-query-failed-reconcile-before-retry/);
 assert.equal(calls,1);
});
test('preserves precise integers, ISO timestamps, JSON and parameter binding',async()=>{
 const db=bind({async query(sql,params){assert.deepEqual(params,['literal']);return {rows:[{id:'9007199254740993',at:new Date(at),data:{n:1},literal:params[0]}]};}});
 assert.deepEqual((await db.query('SELECT $1',[ 'literal' ])).rows,[{id:'9007199254740993',at:at.toISOString(),data:{n:1},literal:'literal'}]);
});
test('actual PostgreSQL migration chain and concurrent scheduler recovery conserve receipts',async()=>{
 const pg=new PGlite();try{
  const files=readdirSync(migrationRoot).filter(f=>f.endsWith('.sql')).sort();
  for(const f of files)await pg.exec(readFileSync(new URL(f,migrationRoot),'utf8'));
  assert.equal((await pg.query("SELECT count(*)::int n FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE'")).rows[0].n,73);
  const db=bind(pg);const calls=await Promise.all(Array.from({length:16},()=>recoverMissedHours({db,now:at,lookbackHours:6,keyPrefix:'recovery-canary-adapter-test-'})));
  assert.equal(calls.reduce((n,x)=>n+x.recoveredCount,0),12);
  const state=await db.query("SELECT (SELECT count(*)::int FROM brain_tasks WHERE task_key LIKE 'recovery-canary-adapter-test-%') tasks,(SELECT count(*)::int FROM brain_events WHERE event_type='missed-hour-recovery-canary') receipts");
  assert.deepEqual(state.rows,[{tasks:12,receipts:12}]);
  assert.equal((await recoverMissedHours({db,now:at,lookbackHours:6,keyPrefix:'recovery-canary-adapter-test-'})).recoveredCount,0);
  await pg.exec("ALTER TABLE brain_events ADD CONSTRAINT adapter_test_reject CHECK(event_type <> 'missed-hour-recovery-canary') NOT VALID");
  await assert.rejects(recoverMissedHours({db,now:at,lookbackHours:1,keyPrefix:'recovery-canary-rollback-test-'}));
  assert.equal((await db.query("SELECT count(*)::int n FROM brain_tasks WHERE task_key LIKE 'recovery-canary-rollback-test-%'")).rows[0].n,0);
 }finally{await pg.close();}
});
test('rejects malformed driver results rather than inventing empty evidence',async()=>{
 const db=bind({async query(){return {rowCount:1}}});
 await assert.rejects(db.query('SELECT 1'),/postgres-adapter-result-invalid/);
});

test('Hyperdrive seam refuses absent binding or unverified cache policy before opening a connection',async()=>{
 const {withHyperdrivePostgres}=await import('../src/provider-neutral-postgres.mjs');
 const open=()=>assert.fail('must not connect');
 const run=()=>assert.fail('must not run');
 for(const options of [{binding:null},{cacheDisabled:false},{ledgerId:'different'}])
  await assert.rejects(withHyperdrivePostgres({binding:{connectionString:'postgres://fixture.invalid/ultron'},open,run,ledgerId:ledger,expectedLedgerId:ledger,cacheDisabled:true,...options}),/postgres-adapter-invalid/);
});
test('Hyperdrive seam uses only bound connection and closes even after ambiguous write failure',async()=>{
 const {withHyperdrivePostgres}=await import('../src/provider-neutral-postgres.mjs');
 let opens=0,closes=0,queries=0;
 const witness={eventId:'1',taskKey:'recovery-canary-fixture-test'};
 const binding={connectionString:'postgres://fixture.invalid/ultron'};
 const open=async value=>{assert.equal(value,binding.connectionString);opens++;return {query(sql){if(sql.startsWith('SELECT e.id'))return {rows:[{id:witness.eventId,task_key:witness.taskKey}]};queries++;throw Error('ambiguous commit');},async end(){closes++;}};};
 await assert.rejects(withHyperdrivePostgres({binding,open,witness,ledgerId:ledger,expectedLedgerId:ledger,cacheDisabled:true,run:db=>db.query('INSERT INTO t VALUES ($1)',[1])}),/postgres-adapter-query-failed-reconcile-before-retry/);
 assert.deepEqual({opens,closes,queries},{opens:1,closes:1,queries:1});
});
test('Hyperdrive seam does not leak connection string or mask original operation error on close',async()=>{
 const {withHyperdrivePostgres}=await import('../src/provider-neutral-postgres.mjs');
 const witness={eventId:'1',taskKey:'recovery-canary-fixture-test'};
 const binding={connectionString:'postgres://fixture.invalid/ultron'};
 const open=async()=>({query(sql){if(sql.startsWith('SELECT e.id'))return {rows:[{id:witness.eventId,task_key:witness.taskKey}]};throw Error('write uncertain');},async end(){throw Error('close failed');}});
 await assert.rejects(withHyperdrivePostgres({binding,open,witness,ledgerId:ledger,expectedLedgerId:ledger,cacheDisabled:true,run:db=>db.query('INSERT INTO t VALUES ($1)',[1])}),/postgres-adapter-query-failed-reconcile-before-retry/);
});

test('committed response loss reconciles to authoritative task and receipt, never retries implicitly',async()=>{
 const pg=new PGlite();try{
  for(const f of ['0001_tasks.sql','0002_events.sql'])await pg.exec(readFileSync(new URL(f,migrationRoot),'utf8'));
  let writes=0;
  const db=bind({async query(sql,params){writes++;await pg.query(sql,params);throw Error('response lost after commit');}});
  const opts={now:at,lookbackHours:1,keyPrefix:'recovery-canary-lost-response-test-'};
  await assert.rejects(recoverMissedHours({...opts,db}),/postgres-adapter-query-failed-reconcile-before-retry/);
  assert.equal(writes,1);
  assert.deepEqual((await pg.query('SELECT (SELECT count(*)::int FROM brain_tasks) AS tasks,(SELECT count(*)::int FROM brain_events) AS receipts')).rows,[{tasks:2,receipts:2}]);
  assert.equal((await recoverMissedHours({...opts,db:bind(pg)})).recoveredCount,0);
 }finally{await pg.close();}
});
test('origin witness rejects a different database before any application query',async()=>{
 const {assertPostgresLedger}=await import('../src/provider-neutral-postgres.mjs');
 const pg=new PGlite();try{
  for(const f of ['0001_tasks.sql','0002_events.sql'])await pg.exec(readFileSync(new URL(f,migrationRoot),'utf8'));
  const db=bind(pg);
  await recoverMissedHours({db,now:at,lookbackHours:1,keyPrefix:'recovery-canary-origin-witness-'});
  const {rows:[row]}=await db.query('SELECT e.id::text AS id,t.task_key FROM brain_events e JOIN brain_tasks t ON t.id=e.task_id ORDER BY e.id LIMIT 1');
  const witness={eventId:row.id,taskKey:row.task_key};
  await assertPostgresLedger(db,witness);
  await assert.rejects(assertPostgresLedger(db,{...witness,taskKey:'recovery-canary-wrong-origin'}),/postgres-ledger-witness-mismatch/);
  await assert.rejects(assertPostgresLedger(db,{eventId:'not-id',taskKey:row.task_key}),/postgres-ledger-witness-invalid/);
 }finally{await pg.close();}
});

test('Hyperdrive refuses invalid witness before connecting and valid-but-wrong witness before any write',async()=>{
 const {withHyperdrivePostgres}=await import('../src/provider-neutral-postgres.mjs');
 let opened=0,closed=0,ran=0;
 const options={binding:{connectionString:'postgres://fixture.invalid/ultron'},ledgerId:ledger,expectedLedgerId:ledger,cacheDisabled:true,
  open:async()=>{opened++;return {query:async()=>({rows:[]}),end:async()=>{closed++;}};},
  run:async()=>{ran++;}};
 await assert.rejects(withHyperdrivePostgres(options),/postgres-ledger-witness-invalid/);
 assert.equal(opened,0);
 await assert.rejects(withHyperdrivePostgres({...options,witness:{eventId:'1',taskKey:'recovery-canary-fixture-test'}}),/postgres-ledger-witness-mismatch/);
 assert.deepEqual({opened,closed,ran},{opened:1,closed:1,ran:0});
});
test('Hyperdrive query errors expose safe SQLSTATE and uncertainty, not driver-supplied secret text',async()=>{
 const {withHyperdrivePostgres}=await import('../src/provider-neutral-postgres.mjs');
 const witness={eventId:'1',taskKey:'recovery-canary-fixture-test'};
 const binding={connectionString:'postgres://fixture.invalid/ultron'};
 const error=Object.assign(Error('synthetic-secret-marker'),{code:'08006',detail:'synthetic-secret-marker'});
 await assert.rejects(withHyperdrivePostgres({binding,witness,ledgerId:ledger,expectedLedgerId:ledger,cacheDisabled:true,
 open:async()=>({query:async sql=>{if(sql.startsWith('SELECT e.id'))return {rows:[{id:witness.eventId,task_key:witness.taskKey}]};throw error;},end:async()=>{}}),
 run:db=>db.query('INSERT INTO t VALUES ($1)',[1])}),err=>{
  assert.equal(err.message,'postgres-adapter-query-failed-reconcile-before-retry');
  assert.equal(err.code,'08006');
  assert.equal(err.cause,undefined);
  assert.doesNotMatch(JSON.stringify(err),/synthetic-secret-marker/);
  return true;
 });
});
test('Hyperdrive callback cannot use captured adapter after its connection scope ends',async()=>{
 const {withHyperdrivePostgres}=await import('../src/provider-neutral-postgres.mjs');
 const witness={eventId:'1',taskKey:'recovery-canary-fixture-test'};
 let retained,calls=0;
 await withHyperdrivePostgres({binding:{connectionString:'postgres://fixture.invalid/ultron'},witness,ledgerId:ledger,expectedLedgerId:ledger,cacheDisabled:true,
 open:async()=>({query:async()=>{calls++;return {rows:[{id:witness.eventId,task_key:witness.taskKey}]};},end:async()=>{}}),run:async db=>{retained=db;}});
 await assert.rejects(retained.query('INSERT INTO t VALUES ($1)',[1]),/postgres-adapter-scope-closed/);
 assert.equal(calls,1);
});
