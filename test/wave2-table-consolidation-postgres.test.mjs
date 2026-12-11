import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {getHfLabView} from '../cloud/hatchable/lib/hf-lab-view.js';
import {admitGithubDelivery} from '../cloud/hatchable/lib/hf-github-receipts.js';

const DATABASE_URL=process.env.DATABASE_URL||'';

test('native postgres: 0059z consolidates hf_lab_cache into hf_github_receipts with zero views and concurrent claim safety',{skip:!DATABASE_URL},async()=>{
 const {default:pg}=await import('pg');
 const pool=new pg.Pool({connectionString:DATABASE_URL});
 const schema='wave2_test_'+Date.now()+'_'+Math.random().toString(16).slice(2,8);
 const client=await pool.connect();
 try{
  await client.query(`CREATE SCHEMA ${schema}`);
  await client.query(`SET search_path TO ${schema}, public`);
  const m20=await readFile(new URL('../cloud/hatchable/migrations/0020_hf_lab_cache.sql',import.meta.url),'utf8');
  const m21=await readFile(new URL('../cloud/hatchable/migrations/0021_hf_github_receipts.sql',import.meta.url),'utf8');
  const m59z=await readFile(new URL('../cloud/hatchable/migrations/0059z_wave2_table_consolidation.sql',import.meta.url),'utf8');
  await client.query(m20);
  await client.query(m21);

  const seedSnap={schema:'ultron.hf-lab.v1',observedAt:'2026-12-10T00:00:00.000Z',workflows:[]};
  await client.query(
   `INSERT INTO hf_lab_cache(id,snapshot,observed_at,lease_until)
    VALUES('owner',$1::jsonb,'2026-12-10T00:00:00.000Z',to_timestamp(0))`,
   [JSON.stringify(seedSnap)]
  );
  const sha='a'.repeat(40);
  const digest='b'.repeat(64);
  await client.query(
   `INSERT INTO hf_github_receipts(delivery_id,run_id,run_attempt,workflow_key,source_sha,conclusion,payload_sha256,state)
    VALUES('11111111-1111-4111-8111-111111111111',999,1,'heldout',$1,'success',$2,'verified')`,
   [sha,digest]
  );

  const beforeTables=(await client.query(
   `SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema=$1 AND table_type='BASE TABLE'`,
   [schema]
  )).rows[0].n;
  assert.equal(beforeTables,2);

  await client.query('BEGIN');
  await client.query(m59z);
  await client.query('COMMIT');

  const afterTables=(await client.query(
   `SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema=$1 AND table_type='BASE TABLE'`,
   [schema]
  )).rows[0].n;
  const afterViews=(await client.query(
   `SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema=$1 AND table_type='VIEW'`,
   [schema]
  )).rows[0].n;
  assert.equal(afterTables,1);
  assert.equal(afterViews,0);

  // Kind guard rejects mixed cache + receipt rows and SQL NULL isolation violations
  await assert.rejects(
   client.query(
    `INSERT INTO hf_github_receipts(cache_key,state,delivery_id,run_id,run_attempt,workflow_key,source_sha,conclusion,payload_sha256)
     VALUES('owner','cache','22222222-2222-4222-8222-222222222222',1000,1,'c06',$1,'success',$2)`,
    [sha,digest]
   ),
   /hf_github_receipts_kind_guard|unique/i
  );
  await assert.rejects(
   client.query(
    `INSERT INTO hf_github_receipts(delivery_id,run_id,run_attempt,workflow_key,source_sha,conclusion,payload_sha256,state,cache_refresh_key)
     VALUES('44444444-4444-4444-8444-444444444444',1002,1,'c06',$1,'success',$2,'pending','sneaky-key')`,
    [sha,digest]
   ),
   /hf_github_receipts_kind_guard/i
  );
  await assert.rejects(
   client.query(
    `INSERT INTO hf_github_receipts(cache_key,state,cache_snapshot,cache_observed_at)
     VALUES(NULL,'cache','{}'::jsonb,now())`
   ),
   /hf_github_receipts_kind_guard/i
  );

  // Adapter receipt admission still works on consolidated table
  const admitted=await admitGithubDelivery({
   db:client,
   deliveryId:'33333333-3333-4333-8333-333333333333',
   event:{runId:1001,runAttempt:1,workflowKey:'c06',sourceSha:sha,conclusion:'success'},
   payloadSha256:digest
  });
  assert.equal(admitted.created,true);

  // Concurrent getHfLabView calls allow at most 1 refresh winner
  const dbAdapter={
   async query(sql,params){
    const c=await pool.connect();
    try{
     await c.query(`SET search_path TO ${schema}, public`);
     return await c.query(sql,params);
    }finally{c.release();}
   }
  };
  let fetches=0;
  const fetchGithub=async()=>{
   fetches++;
   return {
    ok:true,
    async json(){return {workflow_runs:[]};}
   };
  };
  const [a,b]=await Promise.all([
   getHfLabView({db:dbAdapter,fetchGithub,now:()=>'2026-12-11T12:00:00.000Z'}),
   getHfLabView({db:dbAdapter,fetchGithub,now:()=>'2026-12-11T12:00:00.000Z'})
  ]);
  const states=[a.cache.state,b.cache.state].sort();
  assert.deepEqual(states,['refreshed','stale']);
  assert.equal(fetches,1);
 }finally{
  await client.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`).catch(()=>{});
  client.release();
  await pool.end();
 }
});
