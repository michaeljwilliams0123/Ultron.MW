// Native CI-only acceptance; no production connection or credentials.
import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {randomBytes} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {createPostgresAdapter} from '../src/provider-neutral-postgres.mjs';
import {recoverMissedHours,resolveRecoveryCanaryWindow} from '../cloud/hatchable/lib/scheduler-recovery.js';
const run=promisify(execFile);
test('native PostgreSQL independent sessions preserve one task and receipt per recovery slot',
 {skip:process.env.ULTRON_POSTGRES_TEST!=='1',timeout:60000},async()=>{
 const container=process.env.ULTRON_POSTGRES_CONTAINER_ID;
 assert.match(container??'',/^[a-f0-9]{12,64}$/,'requires existing ephemeral CI PostgreSQL container');
 const schema='adapter_test_'+randomBytes(8).toString('hex');
 const args=['exec','-i',container,'psql','-U','ultron','-d','ultron','-X','-q','-t','-A','-F','|','-v','ON_ERROR_STOP=1'];
 const execute=async sql=>(await run('docker',[...args,'-c',"SET statement_timeout='15s'; SET search_path TO "+schema+'; '+sql],{timeout:25000})).stdout.trim();
 const ledger='ci-'+schema;
 const pids=new Set();
 // Only fixed scheduler SQL and synthetic fixtures reach this test-only psql bridge.
 // Real production drivers must use protocol parameter binding, not interpolation.
 const driver={async query(sql,params){
  assert.match(sql,/^WITH slots AS/);
  const values=params.map(x=>{assert.ok(typeof x==='number'&&Number.isSafeInteger(x)||typeof x==='string'&&!x.includes('\\')&&!x.includes('\0'));return typeof x==='number'?String(x):"'"+x.replaceAll("'","''")+"'";});
  const result=await execute('SELECT pg_backend_pid(); PREPARE adapter_recovery AS '+sql+'; EXECUTE adapter_recovery('+values.join(',')+');');
  const [pid,row]=result.split(/\r?\n/);assert.match(pid,/^\d+$/);pids.add(pid);
  const [recovered_count,receipt_count]=row.split('|').map(Number);
  return {rows:[{recovered_count,receipt_count}]};
 }};
 const db=createPostgresAdapter({driver,ledgerId:ledger,expectedLedgerId:ledger,cacheDisabled:true});
 const options={db,now:new Date('2026-12-10T22:00:00Z'),lookbackHours:6,keyPrefix:'recovery-canary-native-adapter-'};
 try{
  await execute('CREATE SCHEMA '+schema);
  for(const f of ['0001_tasks.sql','0002_events.sql'])await execute(readFileSync(new URL('../cloud/hatchable/migrations/'+f,import.meta.url),'utf8'));
  const outcomes=await Promise.all(Array.from({length:16},()=>recoverMissedHours(options)));
  assert.equal(pids.size,16);
  assert.equal(outcomes.reduce((n,x)=>n+x.recoveredCount,0),12);
  assert.equal(await execute('SELECT (SELECT count(*) FROM brain_tasks),(SELECT count(*) FROM brain_events),(SELECT count(DISTINCT task_id) FROM brain_events)'), '12|12|12');
  assert.equal((await recoverMissedHours(options)).recoveredCount,0);
  const key='v2-2026121021-native-rollover';
  const windows=['2026-12-10T22:59:59Z','2026-12-10T23:00:01Z'].map(at=>resolveRecoveryCanaryWindow({key,now:new Date(at)}));
  const rollover=await Promise.all(Array.from({length:16},(_,i)=>recoverMissedHours({db,...windows[i%2],lookbackHours:1})));
  assert.equal(rollover.reduce((n,x)=>n+x.recoveredCount,0),2);
  assert.equal(await execute('SELECT (SELECT count(*) FROM brain_tasks),(SELECT count(*) FROM brain_events),(SELECT count(DISTINCT task_id) FROM brain_events)'), '14|14|14');
  await execute("ALTER TABLE brain_events ADD CONSTRAINT adapter_reject CHECK(event_type <> 'missed-hour-recovery-canary') NOT VALID");
  await assert.rejects(recoverMissedHours({...options,keyPrefix:'recovery-canary-native-rollback-',lookbackHours:1}));
  assert.equal(await execute('SELECT (SELECT count(*) FROM brain_tasks),(SELECT count(*) FROM brain_events)'), '14|14');
 }finally{await execute('DROP SCHEMA IF EXISTS '+schema+' CASCADE');}
});
