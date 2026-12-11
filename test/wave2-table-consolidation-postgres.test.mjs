// Native CI-only acceptance against the existing ephemeral PostgreSQL service.
// No production connection, additional dependency, or credentials.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {randomBytes} from 'node:crypto';
import {getHfLabView} from '../cloud/hatchable/lib/hf-lab-view.js';
import {admitGithubDelivery} from '../cloud/hatchable/lib/hf-github-receipts.js';
const run=promisify(execFile);
test('native PostgreSQL: pre-0060 consolidation conserves rows, rejects mixed domains, and fences concurrent cache refresh',
 {skip:process.env.ULTRON_POSTGRES_TEST!=='1',timeout:90000},async()=>{
 const container=process.env.ULTRON_POSTGRES_CONTAINER_ID;
 assert.match(container??'',/^[a-f0-9]{12,64}$/);
 const schema='wave2_'+randomBytes(8).toString('hex');
 const args=['exec','-i',container,'psql','-U','ultron','-d','ultron','-X','-q','-t','-A','-v','ON_ERROR_STOP=1'];
 const execute=async sql=>(await run('docker',[...args,'-c',"SET statement_timeout='15s'; SET search_path TO "+schema+"; "+sql],{timeout:25000})).stdout.trim();
 const literal=x=>{
  if(x===null)return 'NULL';
  if(typeof x==='number'&&Number.isSafeInteger(x))return String(x);
  assert.equal(typeof x,'string');
  assert.ok(!x.includes('\\')&&!x.includes('\0'));
  return "'"+x.replaceAll("'","''")+"'";
 };
 // Test-only bridge: fixed adapter SQL and synthetic parameters, never user input.
 const db={async query(sql,params=[]){
  assert.match(sql,/^(SELECT|INSERT INTO hf_github_receipts|UPDATE hf_github_receipts)/);
  const wrapped=/^UPDATE/i.test(sql)&&!/RETURNING/i.test(sql)
   ?sql+' RETURNING id':sql;
  const statement='WITH result AS ('+wrapped+") SELECT COALESCE(json_agg(result),'[]'::json) FROM result";
  const output=await execute(params.length?'PREPARE wave2_query AS '+statement+'; EXECUTE wave2_query('+params.map(literal).join(',')+');':statement);
  return {rows:JSON.parse(output)};
 }};
 const tableCount=()=>execute("SELECT count(*) FROM information_schema.tables WHERE table_schema='"+schema+"' AND table_type='BASE TABLE'");
 const sha='a'.repeat(40),digest='b'.repeat(64);
 try{
  await execute('CREATE SCHEMA '+schema);
  for(const file of ['0020_hf_lab_cache.sql','0021_hf_github_receipts.sql'])
   await execute(await readFile(new URL('../cloud/hatchable/migrations/'+file,import.meta.url),'utf8'));
  await execute("INSERT INTO hf_lab_cache(id,snapshot,observed_at,lease_until,refresh_key) VALUES('owner','{\"schema\":\"ultron.hf-lab.v1\",\"observedAt\":\"2026-12-10T00:00:00.000Z\",\"workflows\":[]}'::jsonb,'2026-12-10T00:00:00Z',to_timestamp(0),'historical-refresh')");
  await execute("INSERT INTO hf_github_receipts(delivery_id,run_id,run_attempt,workflow_key,source_sha,conclusion,payload_sha256,state) VALUES('11111111-1111-4111-8111-111111111111',999,1,'heldout','"+sha+"','success','"+digest+"','verified')");
  const historical=await execute('SELECT to_jsonb(t) FROM hf_github_receipts t');
  const cacheBefore=await execute('SELECT jsonb_build_array(id,snapshot,observed_at,lease_until,refresh_key) FROM hf_lab_cache');
  assert.equal(await tableCount(),'2');
  const migration=await readFile(new URL('../cloud/hatchable/migrations/0059z_wave2_table_consolidation.sql',import.meta.url),'utf8');
  await execute('BEGIN; '+migration+' ROLLBACK;');
  assert.equal(await tableCount(),'2');
  assert.equal(await execute('SELECT to_jsonb(t) FROM hf_github_receipts t'),historical);
  await execute('BEGIN; '+migration+' COMMIT;');
  assert.equal(await tableCount(),'1');
  assert.equal(await execute("SELECT count(*) FROM information_schema.views WHERE table_schema='"+schema+"'"),'0');
  assert.equal(await execute("SELECT to_jsonb(t)-ARRAY['cache_key','cache_snapshot','cache_observed_at','cache_refresh_key'] FROM hf_github_receipts t WHERE state='verified'"),historical);
  assert.equal(await execute("SELECT jsonb_build_array(cache_key,cache_snapshot,cache_observed_at,lease_until,cache_refresh_key) FROM hf_github_receipts WHERE state='cache'"),cacheBefore);
  const rejects=async sql=>assert.rejects(execute(sql),e=>/hf_github_receipts_kind_guard/.test(String(e.stderr??e)));
  await rejects("INSERT INTO hf_github_receipts(cache_key,state,cache_snapshot,cache_observed_at) VALUES(NULL,'cache','{}',now())");
  await rejects("INSERT INTO hf_github_receipts(delivery_id,run_id,run_attempt,workflow_key,source_sha,conclusion,payload_sha256,state,cache_refresh_key) VALUES('44444444-4444-4444-8444-444444444444',1002,1,'c06','"+sha+"','success','"+digest+"','pending','mixed')");
  await rejects("UPDATE hf_github_receipts SET claim_token='mixed' WHERE cache_key='owner'");
  const input={db,deliveryId:'33333333-3333-4333-8333-333333333333',event:{runId:1001,runAttempt:1,workflowKey:'c06',sourceSha:sha,conclusion:'success'},payloadSha256:digest};
  const admitted=await admitGithubDelivery(input);
  assert.equal(admitted.created,true);
  const replay=await admitGithubDelivery(input);
  assert.equal(replay.created,false);
  assert.equal(replay.id,admitted.id);
  let fetches=0,releaseFetch,markStarted;
  const started=new Promise(resolve=>{markStarted=resolve;});
  const barrier=new Promise(resolve=>{releaseFetch=resolve;});
  const fetchGithub=async()=>{fetches++;markStarted();await barrier;return {ok:true,json:async()=>({workflow_runs:[]})};};
  const options={db,fetchGithub,now:()=>'2026-12-11T12:00:00.000Z'};
  const first=getHfLabView(options);
  let second;
  try{
   await Promise.race([started,first.then(()=>{throw Error('refresh did not start');})]);
   second=await getHfLabView(options);
   assert.equal(second.cache.state,'stale');
   assert.equal(second.cache.reason,'refresh-already-running');
  }finally{releaseFetch();await first;}
  assert.equal((await first).cache.state,'refreshed');
  assert.equal(fetches,1);
  assert.equal((await getHfLabView(options)).cache.state,'fresh');
  assert.equal(await execute("SELECT count(*) FROM hf_github_receipts WHERE state='cache'"),'1');
  assert.equal(await execute("SELECT count(*) FROM hf_github_receipts WHERE state<>'cache'"),'2');
 }finally{await execute('DROP SCHEMA IF EXISTS '+schema+' CASCADE');}
});
