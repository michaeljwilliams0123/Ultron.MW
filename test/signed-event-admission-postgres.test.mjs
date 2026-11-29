// Native PostgreSQL concurrency proof; isolated schema, no production state.
import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {readFileSync} from 'node:fs';
const run=promisify(execFile);
test('real PostgreSQL serializes signed admission, replay, conflict and atomic rollback',{skip:process.env.ULTRON_POSTGRES_TEST!=='1'},async()=>{
 const container=process.env.ULTRON_POSTGRES_CONTAINER_ID;
 assert.match(container??'',/^[a-f0-9]{12,64}$/);
 const schema='signed_admission_test_'+process.pid;
 const sql=async(s)=>{const r=await run('docker',['exec',container,'psql','-U','ultron','-d','ultron','-X','-q','-t','-A','-F','|','-v','ON_ERROR_STOP=1','-c','SET search_path TO '+schema+'; '+s]);return r.stdout.trim();};
 const migrations=['0001_tasks.sql','0002_events.sql','0009_signed_event_inbox.sql','0056_signed_admission_guard.sql'];
 const call=(id,key,digest='a'.repeat(64))=>"SELECT admission_status FROM brain_admit_signed_event('composio-v3','"+id+"','webhook-"+key.repeat(40)+"','"+digest+"','repo.inspect')";
 try{
  await sql('CREATE SCHEMA '+schema);
  for(const m of migrations)await sql(readFileSync(new URL('../cloud/hatchable/migrations/'+m,import.meta.url),'utf8'));
  await sql("INSERT INTO brain_tasks(task_key,objective) SELECT 'fixture-'||i,'repo.inspect' FROM generate_series(1,99) i");
  const [a,b]=await Promise.all([sql(call('delivery-fixture-a','a')),sql(call('delivery-fixture-b','b'))]);
  assert.deepEqual([a,b].sort(),['created','queue-full']);
  const win=a==='created'?['delivery-fixture-a','a']:['delivery-fixture-b','b'];
  assert.equal(await sql(call(...win)),'duplicate-delivery');
  assert.equal(await sql(call(...win,'b'.repeat(64))),'delivery-id-conflict');
  assert.equal(await sql("SELECT (SELECT count(*) FROM brain_tasks WHERE status='queued'),(SELECT count(*) FROM brain_signed_inbox),(SELECT count(*) FROM brain_events)"),'100|1|1');
  await sql("UPDATE brain_tasks SET status='done' WHERE task_key='fixture-1'");
  await sql("INSERT INTO brain_tasks(task_key,objective,status) VALUES('webhook-"+'c'.repeat(40)+"','repo.inspect','done')");
  await assert.rejects(sql(call('delivery-fixture-c','c')));
  assert.equal(await sql("SELECT count(*) FROM brain_signed_inbox WHERE delivery_id='delivery-fixture-c'"),'0');
 }finally{await sql('DROP SCHEMA IF EXISTS '+schema+' CASCADE');}
});
