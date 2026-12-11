import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
import {recoverMissedHours} from '../cloud/hatchable/lib/scheduler-recovery.js';

const AT='2026-11-09T15:15:00.000Z';
async function setup(){
 const db=new PGlite();
 await db.exec(`CREATE TABLE brain_tasks(
  id BIGSERIAL PRIMARY KEY,task_key TEXT NOT NULL UNIQUE,objective TEXT NOT NULL);
 CREATE TABLE brain_events(id BIGSERIAL PRIMARY KEY,task_id BIGINT REFERENCES brain_tasks(id),
  event_type TEXT NOT NULL,details JSONB NOT NULL DEFAULT '{}'::jsonb,created_at TIMESTAMPTZ DEFAULT now());`);
 return db;
}
test('C02: lost hourly slots backfill read-only tasks and independent recovery receipts once',async()=>{
 const db=await setup();
 try{
  await db.exec(`INSERT INTO brain_tasks(task_key,objective) VALUES
   ('hourly-2026110914','repo.inspect'),
   ('council-hourly-2026110914','council.review');`);
  const first=await recoverMissedHours({db,now:new Date(AT),lookbackHours:6});
  assert.equal(first.recoveredCount,10);
  assert.equal(first.windowHours,6);
  assert.equal(first.oldestHour,'2026110909');
  assert.equal(first.newestHour,'2026110914');
  const tasks=(await db.query("SELECT task_key,objective FROM brain_tasks ORDER BY task_key")).rows;
  assert.equal(tasks.length,12);
  assert.ok(tasks.some(x=>x.task_key==='hourly-2026110909'));
  assert.ok(tasks.some(x=>x.task_key==='council-hourly-2026110913'));
  assert.ok(!tasks.some(x=>x.task_key==='hourly-2026110901'));
  const ev=(await db.query("SELECT event_type,details FROM brain_events ORDER BY id")).rows;
  assert.equal(ev.length,10);
  assert.ok(ev.every(x=>x.event_type==='missed-hour-recovered'));
  assert.ok(ev.every(x=>x.details?.paidCents===0));
  assert.ok(ev.every(x=>/^20261109(?:09|1[0-4])$/.test(x.details?.scheduledHour||'')));
  assert.equal((await recoverMissedHours({db,now:new Date(AT),lookbackHours:6})).recoveredCount,0);
  assert.equal((await db.query('SELECT count(*)::int n FROM brain_events')).rows[0].n,10);
 }finally{await db.close();}
});
test('C02: live recovery canary uses isolated tasks and receipts that cannot count toward the scheduler SLO',async()=>{
 const db=await setup();
 try{
  const options={db,now:new Date(AT),lookbackHours:1,
   keyPrefix:'recovery-canary-issue-184-live-01-'};
  const first=await recoverMissedHours(options);
  assert.equal(first.recoveredCount,2);
  assert.equal(first.receiptEventType,'missed-hour-recovery-canary');
  assert.equal(first.evidenceClass,'explicit-live-canary-not-slo');
  const tasks=(await db.query('SELECT task_key,objective FROM brain_tasks ORDER BY task_key')).rows;
  assert.deepEqual(tasks.map(x=>x.task_key),[
   'recovery-canary-issue-184-live-01-council-hourly-2026110914',
   'recovery-canary-issue-184-live-01-hourly-2026110914']);
  const events=(await db.query('SELECT event_type,details FROM brain_events ORDER BY id')).rows;
  assert.equal(events.length,2);
  assert.ok(events.every(x=>x.event_type==='missed-hour-recovery-canary'));
  assert.ok(events.every(x=>x.details?.recovery==='explicit-live-canary'));
  assert.ok(events.every(x=>x.details?.evidenceClass==='explicit-live-canary-not-slo'));
  assert.ok(events.every(x=>x.details?.paidCents===0));
  assert.equal((await recoverMissedHours(options)).recoveredCount,0);
  assert.equal((await db.query('SELECT count(*)::int n FROM brain_events')).rows[0].n,2);
 }finally{await db.close();}
});
test('C02: recovery rejects over-broad windows and cannot forge scheduler fire evidence',async()=>{
 const db=await setup();
 try{
  for(const hours of [0,-1,7,100,NaN,1.5]){
   await assert.rejects(recoverMissedHours({db,now:new Date(AT),lookbackHours:hours}),/scheduler-recovery-input-invalid/);
  }
  await assert.rejects(recoverMissedHours({db,now:new Date('invalid'),lookbackHours:6}),/scheduler-recovery-input-invalid/);
  await assert.rejects(recoverMissedHours({db,now:new Date(AT),lookbackHours:1,
   keyPrefix:'hourly-'}),/scheduler-recovery-input-invalid/);
  assert.equal((await db.query('SELECT count(*)::int n FROM brain_events')).rows[0].n,0);
  assert.equal((await db.query('SELECT count(*)::int n FROM brain_tasks')).rows[0].n,0);
 }finally{await db.close();}
});
test('C02: live canary route is admin-only, bounded and explicitly excluded from SLO evidence',()=>{
 const text=readFileSync(new URL('../cloud/hatchable/api/brain/scheduler-recovery-canary.js',import.meta.url),'utf8');
 assert.match(text,/access='admin'/);
 assert.match(text,/methods=\['POST'\]/);
 assert.match(text,/lookbackHours:1/);
 assert.match(text,/recovery-canary-/);
 assert.match(text,/explicit-live-canary-not-slo/);
 assert.match(text,/scheduler\.now\('\/api\/brain\/run'/);
 assert.doesNotMatch(text,/api\.github\.com|gitlab\.com|browser\.action/);
});
test('C02: existing hourly tick invokes bounded read-only recovery, without extra cron or provider calls',()=>{
 const text=readFileSync(new URL('../cloud/hatchable/lib/scheduler-dispatch.js',import.meta.url),'utf8');
 assert.match(text,/recoverMissedHours\(/);
 assert.match(text,/lookbackHours:6/);
 assert.match(text,/recovered_count/);
 assert.doesNotMatch(text,/api\.github\.com|gitlab\.com|browser\.action/);
});

test('v2 canary key binds one immutable UTC slot across hour rollover with conserved receipts',async()=>{
 const {resolveRecoveryCanaryWindow}=await import('../cloud/hatchable/lib/scheduler-recovery.js');
 const db=await setup();
 try{
  const key='v2-2026110914-fixture01';
  const before=new Date('2026-11-09T15:59:59Z'),after=new Date('2026-11-09T16:00:01Z');
  const first=resolveRecoveryCanaryWindow({key,now:before});
  const replay=resolveRecoveryCanaryWindow({key,now:after});
  assert.equal(first.now.toISOString(),replay.now.toISOString());
  assert.equal(first.mode,'immutable-slot-v2');
  assert.equal((await recoverMissedHours({db,...first,lookbackHours:1})).recoveredCount,2);
  assert.equal((await recoverMissedHours({db,...replay,lookbackHours:1})).recoveredCount,0);
  assert.deepEqual((await db.query('SELECT (SELECT count(*)::int FROM brain_tasks) AS tasks,(SELECT count(*)::int FROM brain_events) AS receipts')).rows,[{tasks:2,receipts:2}]);
 }finally{await db.close();}
});
test('v2 canary rejects invalid, current, future and expired UTC slots without fallback',async()=>{
 const {resolveRecoveryCanaryWindow}=await import('../cloud/hatchable/lib/scheduler-recovery.js');
 for(const key of ['v2-2026113114-fixture01','v2-2026110915-fixture01','v2-2026110916-fixture01','v2-2026110908-fixture01','v2-invalid-fixture01','v2-2026110914-x']){
  assert.throws(()=>resolveRecoveryCanaryWindow({key,now:new Date(AT)}),/recovery-canary-window-invalid/);
 }
 const legacy=resolveRecoveryCanaryWindow({key:'legacy-fixture01',now:new Date(AT)});
 assert.equal(legacy.mode,'legacy-hour-relative');
 assert.equal(legacy.now.toISOString(),AT);
});

test('legacy recovery request keys are hour-relative and must not be used for cross-hour retry',async()=>{
 const {resolveRecoveryCanaryWindow}=await import('../cloud/hatchable/lib/scheduler-recovery.js');
 const db=await setup();
 try{
  const key='legacy-rollover-fixture';
  for(const now of [new Date('2026-11-09T15:59:59Z'),new Date('2026-11-09T16:00:01Z')]){
   assert.equal((await recoverMissedHours({db,...resolveRecoveryCanaryWindow({key,now}),lookbackHours:1})).recoveredCount,2);
  }
  assert.equal((await db.query('SELECT count(*)::int AS n FROM brain_tasks')).rows[0].n,4);
 }finally{await db.close();}
});
