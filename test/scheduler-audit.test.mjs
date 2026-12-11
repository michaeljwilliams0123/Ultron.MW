import test from 'node:test';
import assert from 'node:assert/strict';
import {readSchedulerAudit} from '../cloud/hatchable/lib/scheduler-audit.js';

const fixture={window_end_slot:"2026-11-29T00:00Z",on_time_60s_first_attempt_candidates:1,expected_slots:24,recorded_slots:23,missing_slots:1,
 completed_slots:22,pending_slots:1,historical_reconciled:20,
 pickup_slo_breaches:21,on_time_first_attempt_candidates:2};

test('BUG-184 audit separates missing, pending, historical repairs and clean first-attempt candidates',async()=>{
 let calls=0;
 const db={async query(sql,params){
  calls++;
  assert.deepEqual(params,[24,null]);
  assert.match(sql,/generate_series/);
  assert.match(sql,/historicalReconciliation/);
  assert.match(sql,/jsonb_exists/);
  assert.doesNotMatch(sql,/\s\?\s/);
  assert.match(sql,/repo_attempts=1 AND council_attempts=1/);
  assert.doesNotMatch(sql,/UPDATE brain_scheduler_slots/);
  return {rows:[fixture]};
 }};
 const result=await readSchedulerAudit({db,windowHours:24});
 assert.deepEqual(result,{windowHours:24,windowEndSlot:"2026-11-29T00:00Z",expectedSlots:24,recordedSlots:23,
  missingSlots:1,completedSlots:22,pendingSlots:1,historicalReconciled:20,
  pickupSloBreaches:21,onTimeFirstAttemptCandidates:2,onTime60sFirstAttemptCandidates:1});
 assert.equal(calls,1);
 assert.equal(Object.isFrozen(result),true);
});

test('BUG-184 rejects unsafe windows and non-read database access',async()=>{
 for(const windowHours of [0,1,25,167,169,'24',null]){
  await assert.rejects(()=>readSchedulerAudit({db:{query:async()=>({rows:[fixture]})},windowHours}),/invalid-scheduler-audit-input/);
 }
 await assert.rejects(()=>readSchedulerAudit({db:{},windowHours:24}),/invalid-scheduler-audit-input/);
});

test('BUG-184 rejects inconsistent or malformed aggregates rather than producing false SLO receipts',async()=>{
 for(const bad of [{...fixture,missing_slots:2},{...fixture,on_time_first_attempt_candidates:23},
  {...fixture,expected_slots:'NaN'}, {...fixture,completed_slots:-1}]){
  await assert.rejects(()=>readSchedulerAudit({db:{query:async()=>({rows:[bad]})},windowHours:24}),
   /scheduler-audit-inconsistent|invalid-scheduler-aggregate/);
 }
});

test('BUG-184 168-hour window is supported without claiming acceptance',async()=>{
 const db={query:async(sql,params)=>{
  assert.deepEqual(params,[168,null]);
  return {rows:[{...fixture,expected_slots:168,missing_slots:145}]};
 }};
 const result=await readSchedulerAudit({db,windowHours:168});
 assert.equal(result.expectedSlots,168);
 assert.equal(result.onTimeFirstAttemptCandidates,2);
});

// Execute the actual audit SQL on disposable PostgreSQL, not a mock aggregate.
// At 01:17:20 the current slot is still inside its 900-second allowance.
test('closed pickup windows exclude the current grace period and separately measure the 60-second target',async()=>{
 const {PGlite}=await import('@electric-sql/pglite');
 const pg=new PGlite();
 try{
  await pg.exec(`CREATE TABLE brain_scheduler_slots(slot_key text PRIMARY KEY,completion_status text,evidence jsonb,pickup_lag_seconds integer,classification text);
   CREATE TABLE brain_tasks(task_key text PRIMARY KEY,status text,attempts integer,last_result jsonb);`);
  for(const [key,lag,kind] of [['2026-11-29T00:00Z',21,'scheduled'],['2026-11-28T23:00Z',75,'scheduled'],['2026-11-28T22:00Z',10,'recovery']]){
   await pg.query('INSERT INTO brain_scheduler_slots VALUES($1,$2,$3::jsonb,$4,$5)',[key,'done',JSON.stringify({primaryOnTime:true,sloBreach:false}),lag,kind]);
   const hour=key.slice(0,13).replace(/[-T]/g,'');
   for(const prefix of ['hourly-','council-hourly-'])await pg.query('INSERT INTO brain_tasks VALUES($1,$2,$3,$4::jsonb)',[prefix+hour,'done',1,JSON.stringify({source:'github-api'})]);
  }
  const audit=await readSchedulerAudit({db:pg,windowHours:24,asOf:'2026-11-29T01:17:20Z'});
  assert.equal(audit.windowEndSlot,'2026-11-29T00:00Z');
  assert.equal(audit.recordedSlots,3);
  assert.equal(audit.onTimeFirstAttemptCandidates,2);
  assert.equal(audit.onTime60sFirstAttemptCandidates,1);
  const expired=await readSchedulerAudit({db:pg,windowHours:24,asOf:'2026-11-29T01:32:01Z'});
  assert.equal(expired.windowEndSlot,'2026-11-29T01:00Z');
  assert.equal(expired.missingSlots,21);
 }finally{await pg.close()}
});

// Only an explicit, valid UTC instant can override the clock in this read-only audit.
test('rejects ambiguous or impossible UTC audit timestamps before any SQL',async()=>{
 const db={query:async()=>{throw Error('unexpected SQL')}};
 for(const asOf of ['',true,1,{},'2026-11-29','2026-11-29T01:17:20','2026-11-29T01:17:20+01:00','2026-02-30T01:17:20Z','2026-11-29T24:00:00Z','not-a-date']){
  await assert.rejects(readSchedulerAudit({db,windowHours:24,asOf}),/invalid-scheduler-audit-input/);
 }
});
test('accepts explicit UTC seconds and millisecond instants',async()=>{
 for(const asOf of ['2026-11-29T01:17:20Z','2026-11-29T01:17:20.123Z']){
  const db={query:async(sql,params)=>{
   assert.deepEqual(params,[24,asOf]);
   return {rows:[fixture]};
  }};
  const audit=await readSchedulerAudit({db,windowHours:24,asOf});
  assert.equal(audit.windowEndSlot,'2026-11-29T00:00Z');
  assert.equal(audit.onTime60sFirstAttemptCandidates,1);
 }
});

// Exercise the actual PostgreSQL query across both windows, with mutually
// contradictory ledger fields to ensure positive evidence cannot mask lateness.
test('matrix rejects contradictory pickup evidence and includes exact 60s and 900s boundaries',async()=>{
 const {PGlite}=await import('@electric-sql/pglite');
 const {readFile}=await import('node:fs/promises');
 const pg=new PGlite();
 try{
  const migration=await readFile(new URL('../cloud/hatchable/migrations/0045_deep_mutation_and_slots.sql',import.meta.url),'utf8');
  await pg.exec(migration.slice(migration.indexOf('CREATE TABLE IF NOT EXISTS brain_scheduler_slots')));
  await pg.exec('CREATE TABLE brain_tasks(task_key text PRIMARY KEY,status text,attempts integer,last_result jsonb)');
  const cases=[
   [30,'scheduled','done',true,false,1,'github-api'],
   [60,'scheduled','done',true,false,1,'github-api'],
   [61,'scheduled','done',true,false,1,'github-api'],
   [900,'scheduled','done',true,false,1,'github-api'],
   [901,'scheduled','done',true,false,1,'github-api'],
   [null,'scheduled','done',true,false,1,'github-api'],
   [10,'recovery','done',true,false,1,'github-api'],
   [10,'missing','done',true,false,1,'github-api'],
   [10,'scheduled','done',true,true,1,'github-api'],
   [10,'scheduled','pending',true,false,1,'github-api'],
   [10,'scheduled','failed',true,false,1,'github-api'],
   [10,'scheduled','done',true,false,2,'github-api'],
   [10,'scheduled','done',true,false,1,'other'],
   [10,'scheduled','done',false,false,1,'github-api']
  ];
  const base=Date.parse('2026-11-29T00:00:00Z');
  for(let i=0;i<cases.length;i++){
   const [lag,classification,status,primary,historical,attempts,source]=cases[i];
   const time=base-i*3600000,key=new Date(time).toISOString().slice(0,13)+':00Z';
   const evidence={primaryOnTime:primary,sloBreach:!primary};
   if(historical)evidence.historicalReconciliation='verified-terminal-receipts';
   await pg.query('INSERT INTO brain_scheduler_slots(slot_key,declared_minute,actual_pickup_at,pickup_lag_seconds,classification,completion_status,evidence) VALUES($1,17,$2,$3,$4,$5,$6::jsonb)',[key,lag===null?null:new Date(time+1020000+lag*1000).toISOString(),lag,classification,status,JSON.stringify(evidence)]);
   const hour=key.slice(0,13).replace(/[-T]/g,'');
   for(const prefix of ['hourly-','council-hourly-'])await pg.query('INSERT INTO brain_tasks VALUES($1,$2,$3,$4::jsonb)',[prefix+hour,'done',attempts,JSON.stringify({source})]);
  }
  for(const windowHours of [24,168]){
   const audit=await readSchedulerAudit({db:pg,windowHours,asOf:'2026-11-29T00:32:01Z'});
   assert.equal(audit.windowEndSlot,'2026-11-29T00:00Z');
   assert.equal(audit.recordedSlots,14);
   assert.equal(audit.missingSlots,windowHours-14);
   assert.equal(audit.onTimeFirstAttemptCandidates,4);
   assert.equal(audit.onTime60sFirstAttemptCandidates,2);
  }
 }finally{await pg.close()}
});

test('scheduler audit refuses null/coerced counts and impossible closed-window totals',async()=>{
 for(const bad of [
  {...fixture,pickup_slo_breaches:null},
  {...fixture,pickup_slo_breaches:false},
  {...fixture,pickup_slo_breaches:''},
  {...fixture,pickup_slo_breaches:'0'},
  {...fixture,expected_slots:23,missing_slots:0},
  {...fixture,completed_slots:23,pending_slots:1},
  {...fixture,historical_reconciled:24},
  {...fixture,pickup_slo_breaches:24}
 ]){
  await assert.rejects(readSchedulerAudit({db:{query:async()=>({rows:[bad]})},windowHours:24}),/invalid-scheduler-aggregate|scheduler-audit-inconsistent/);
 }
});

test('BUG-524 contradictory or non-boolean pickup evidence must never qualify as on-time',async()=>{
 const {PGlite}=await import('@electric-sql/pglite');
 const pg=new PGlite();
 try{
  await pg.exec("CREATE TABLE brain_scheduler_slots(slot_key text PRIMARY KEY,completion_status text,evidence jsonb,pickup_lag_seconds integer,classification text); CREATE TABLE brain_tasks(task_key text PRIMARY KEY,status text,attempts integer,last_result jsonb);");
  const flags=[
   {primaryOnTime:true,sloBreach:false},
   {primaryOnTime:true,sloBreach:true},
   {primaryOnTime:true},
   {primaryOnTime:'true',sloBreach:false},
   {primaryOnTime:true,sloBreach:'false'},
   {primaryOnTime:true,sloBreach:null},
   {primaryOnTime:true,sloBreach:false,historicalReconciliation:'verified-terminal-receipts'}
  ];
  for(let i=0;i<flags.length;i++){
   const key=new Date(Date.parse('2026-11-29T00:00:00Z')-i*3600000).toISOString().slice(0,13)+':00Z';
   await pg.query("INSERT INTO brain_scheduler_slots VALUES($1,'done',$2::jsonb,30,'scheduled')",[key,JSON.stringify(flags[i])]);
   const hour=key.slice(0,13).replace(/[-T]/g,'');
   for(const prefix of ['hourly-','council-hourly-'])await pg.query("INSERT INTO brain_tasks VALUES($1,'done',1,'{\"source\":\"github-api\"}'::jsonb)",[prefix+hour]);
  }
  for(const windowHours of [24,168]){
   const a=await readSchedulerAudit({db:pg,windowHours,asOf:'2026-11-29T00:32:01Z'});
   assert.equal(a.recordedSlots,7);
   assert.equal(a.onTimeFirstAttemptCandidates,1);
   assert.equal(a.onTime60sFirstAttemptCandidates,1);
   assert.equal(a.pickupSloBreaches,1);
  }
 }finally{await pg.close();}
});
