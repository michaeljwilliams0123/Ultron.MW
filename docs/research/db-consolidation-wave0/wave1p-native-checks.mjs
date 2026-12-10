import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {admitGithubDelivery} from '../../../cloud/hatchable/lib/hf-github-receipts.js';
const load=p=>readFile(new URL(p,import.meta.url),'utf8');
const uuid='11111111-1111-4111-8111-111111111111';
const event={runId:123456,runAttempt:1,workflowKey:'c06',sourceSha:'a'.repeat(40),conclusion:'success'};
const digest='b'.repeat(64);
export async function exerciseHfStore(db,apply,workers){
 const q=async(s,p=[]) => (await db.query(s,p)).rows;
 const snapshot=async()=>[await q('SELECT * FROM hf_lab_cache ORDER BY id'),await q('SELECT * FROM hf_github_receipts ORDER BY id')];
 await q("INSERT INTO hf_lab_cache(id,snapshot,observed_at) VALUES('owner','{\"fixture\":true}',now())");
 const seed=await admitGithubDelivery({db,deliveryId:uuid,event,payloadSha256:digest});
 assert.equal(seed.created,true);
 const before=await snapshot();
 const count=async()=>Number((await q("SELECT count(*) n FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE' AND table_name IN ('hf_lab_cache','hf_github_receipts','hf_workflow_store')"))[0].n);
 if(!process.env.WAVE1P_RED){
  const sql=await load('./wave1p-hf-store.sql');
  await db.query('BEGIN');try{await db.query(sql);}finally{await db.query('ROLLBACK');}
  assert.equal(await count(),2);assert.deepEqual(await snapshot(),before);
  await apply(sql);
 }
 assert.equal(await count(),1);assert.deepEqual(await snapshot(),before);
 // Exact receipt admission implementation, map ONLY the insert (ON CONFLICT requires physical table).
 const adapt=c=>({query:(sql,args)=>c.query(sql.replace(/INSERT INTO hf_github_receipts\b/,'INSERT INTO hf_workflow_store'),args)});
 const args={deliveryId:'22222222-2222-4222-8222-222222222222',event:{...event,runId:123457},payloadSha256:digest};
 const results=await Promise.all(workers.map(c=>admitGithubDelivery({db:adapt(c),...args})));
 assert.equal(results.filter(x=>x.created).length,1);assert.equal(new Set(results.map(x=>x.id)).size,1);
 assert.ok(results[0].id>seed.id);
 await assert.rejects(admitGithubDelivery({db:adapt(db),...args,payloadSha256:'c'.repeat(64)}),/delivery-id-conflict/);
 // Cache lease SQL is the original clause with direct physical key and explicit receipt NULLs.
 const claim=`INSERT INTO hf_workflow_store(id,cache_id,snapshot,observed_at,lease_until,refresh_key,state,artifact_evidence,verification_attempts,next_attempt_at,created_at,updated_at)
 VALUES(0,'owner','{}'::jsonb,to_timestamp(0),now()+interval '45 seconds',$1,NULL,NULL,NULL,NULL,NULL,NULL)
 ON CONFLICT(cache_id) DO UPDATE SET lease_until=now()+interval '45 seconds',refresh_key=EXCLUDED.refresh_key
 WHERE hf_workflow_store.lease_until < now() RETURNING cache_id AS id`;
 const claims=await Promise.all(workers.map((c,i)=>c.query(claim,['wave1p-'+i])));
 assert.equal(claims.reduce((n,r)=>n+r.rowCount,0),1);
 const winner=claims.findIndex(r=>r.rowCount===1);
 const cacheUpdate=`UPDATE hf_lab_cache SET snapshot=$2::jsonb,observed_at=$3::timestamptz,lease_until=to_timestamp(0),refresh_key=NULL WHERE id='owner' AND refresh_key=$1 RETURNING id`;
 assert.equal((await db.query(cacheUpdate,['wrong','{}',new Date().toISOString()])).rowCount,0);
 assert.equal((await db.query(cacheUpdate,['wave1p-'+winner,'{"fresh":true}',new Date().toISOString()])).rowCount,1);
 // Exercise exact reconciler claim SQL (view must preserve row locking).
 const source=await load('../../../cloud/hatchable/api/brain/hf-github-reconcile.js');
 const reconcile=source.match(/db.query\(`(UPDATE hf_github_receipts[\s\S]*?RETURNING id,run_id,run_attempt,workflow_key,source_sha,conclusion,claim_token)`,/)[1];
 const receipts=await Promise.all(workers.map((c,i)=>c.query(reconcile,['receipt-'+i])));
 assert.equal(receipts.reduce((n,r)=>n+r.rowCount,0),2);
 assert.equal(new Set(receipts.flatMap(r=>r.rows.map(x=>x.id))).size,2);
 await assert.rejects(q("UPDATE hf_workflow_store SET snapshot='{}' WHERE cache_id IS NULL"),/check constraint/);
 await assert.rejects(q("UPDATE hf_workflow_store SET state='pending' WHERE cache_id='owner'"),/check constraint/);
 await assert.rejects(q("UPDATE hf_workflow_store SET state=NULL WHERE cache_id IS NULL"),/check constraint/);
 assert.equal((await q('SELECT count(*)::int n FROM hf_github_receipts'))[0].n,2);
 assert.equal((await q('SELECT count(*)::int n FROM hf_lab_cache'))[0].n,1);
}
