import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const load=p=>readFile(new URL(p,import.meta.url),'utf8');
const h='a'.repeat(64),sha='e2dda037f6d0512abf66d5a9666f98c1d62f2f92';
export async function exerciseTypedEvidence(db,apply,workers){
 const q=async(s,p=[]) => (await db.query(s,p)).rows;
 const ccols='task_key,stop_version,owner,provider_run_id,source_sha,artifact_id,artifact_digest,model_decision,paid_cents,evidence_type';
 const gcols='receipt_key,fingerprint,scenario,source_sha,operation,requested_cost_cents,expected_profile_version,expected_stop_version,task_id,provided_fencing_generation,pr_number,pr_head_sha,disposition,reason,provider_writes,observed';
 const rcols='repository,version,pinned_version,source_url,published_at,priority,first_task_id';
 const cargs=k=>[k,1,'michaeljwilliams0123',41775191071,sha,13295973797,'sha256:'+h,'verified',0,'independent-github-run-and-artifact-metadata'];
 const gargs=k=>[k,h,'positive-cost',sha,'repo.inspect',1,1,1,null,null,null,null,'positive-cost-denied',JSON.stringify({synthetic:true})];
 const task=(await q("INSERT INTO brain_tasks(task_key,objective) VALUES('wave1o-research-fixture','research.intake') RETURNING id"))[0].id;
 const snap=async()=>{const out=[];for(const t of ['c06_live_receipts','governance_acceptance_receipts','brain_research_observations'])out.push(await q('SELECT * FROM '+t+' ORDER BY 1,2,3'));return out;};
 const extract=(s,n)=>{const match=s.match(new RegExp('const '+n+'=`([\\s\\S]*?)`;'));assert.ok(match);return match[1];};
 // The independent C06 PostgreSQL fix is required on the deployed runtime.
 const c=extract(await load('../../../cloud/hatchable/api/brain/c06-live-canary.js'),'INSERT').replace('SELECT $1,$2,$3,$4,$5,$6,$7,$8,$9,$10','SELECT $1,$2::integer,$3,$4,$5,$6,$7,$8,$9,$10');
 const g=extract(await load('../../../cloud/hatchable/lib/governance-acceptance.js'),'INSERT');
 // Seed using original schemas. Use exact original insert statements.
 await q("UPDATE brain_runtime_control SET paused=false WHERE id=1");
 const stop=Number((await q("SELECT version FROM brain_runtime_control WHERE id=1"))[0].version);
 const ca=k=>{const a=cargs(k);a[1]=stop;return a;};
 assert.equal((await db.query(c,ca('c06-wave1o-seed'))).rowCount,1);
 assert.equal((await db.query(g,gargs('gov:wave1o-seed'))).rowCount,1);
 await q("INSERT INTO brain_research_observations("+rcols+") VALUES('fixture/repo','v2','v1','https://github.com/fixture/repo',now(),55,$1)",[task]);
 const before=await snap();
 const count=async()=>Number((await q("SELECT count(*) n FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE' AND table_name IN ('c06_live_receipts','governance_acceptance_receipts','brain_research_observations','brain_typed_evidence')"))[0].n);
 if(!process.env.WAVE1O_RED){
  const sql=await load('./wave1o-typed-evidence.sql');
  await db.query('BEGIN');try{await db.query(sql);}finally{await db.query('ROLLBACK');}
  assert.equal(await count(),3);assert.deepEqual(await snap(),before);
  await apply(sql);
 }
 assert.equal(await count(),1);assert.deepEqual(await snap(),before);
 const prefix=(s,p)=>s.split(',').map(x=>p+'_'+x.trim()).join(',');
 function adapt(sql,table,p){
  const re=new RegExp('INSERT INTO '+table+'\\s*\\(([^)]+)\\)');
  assert.match(sql,re);
  return sql.replace(re,(_,cols)=>'INSERT INTO brain_typed_evidence('+prefix(cols,p)+')')
   .replace(/ON CONFLICT\s*\(([^)]+)\)/,(_,cols)=>'ON CONFLICT('+prefix(cols,p)+')')
   .replace(/RETURNING\s+([\s\S]+)$/,(_,cols)=>'RETURNING '+cols.split(',').map(x=>p+'_'+x.trim()+' AS '+x.trim()).join(','));
 }
 const cw=adapt(c,'c06_live_receipts','c'),gw=adapt(g,'governance_acceptance_receipts','g');
 const raw=await load('../../../cloud/hatchable/lib/brain-runner.js');
 const r=raw.match(/research_new AS \(\s*(INSERT INTO brain_research_observations[\s\S]*?)\s*\), research_observation_receipts AS/)[1];
 const rw=adapt(r,'brain_research_observations','r');
 const rr="WITH moved AS (SELECT id,objective FROM brain_tasks WHERE id=$2) "+rw;
 const payload=JSON.stringify({observations:[{repository:'fixture/repo',version:'v3',pinnedVersion:'v1',sourceUrl:'https://github.com/fixture/repo',publishedAt:new Date().toISOString(),priority:60,status:'candidate'}]});
 for(const [sql,args] of [[cw,ca('c06-wave1o-race')],[gw,gargs('gov:wave1o-race')],[rr,[payload,task]]]){
  const results=await Promise.all(workers.map(c=>c.query(sql,args)));assert.equal(results.reduce((n,x)=>n+x.rowCount,0),1);
 }
 const after=await snap();assert.ok(after.every(x=>x.length===2));assert.ok(BigInt(after[0][1].id)>BigInt(before[0][0].id));assert.ok(BigInt(after[1][1].id)>BigInt(before[1][0].id));
 await assert.rejects(q("UPDATE governance_acceptance_receipts SET reason='owner-paused'"),/immutable/);
 await assert.rejects(q("DELETE FROM governance_acceptance_receipts"),/immutable/);
 await assert.rejects(q("UPDATE brain_typed_evidence SET g_receipt_key='gov:cross-domain' WHERE c_task_key IS NOT NULL"),/immutable|check constraint/);
 await assert.rejects(q("UPDATE brain_typed_evidence SET c_paid_cents=1 WHERE c_task_key IS NOT NULL"),/check constraint/);
 await assert.rejects(q("UPDATE brain_typed_evidence SET r_first_task_id=999999999 WHERE r_repository IS NOT NULL"),/foreign key/);
 await assert.rejects(q("INSERT INTO brain_typed_evidence(r_repository,r_version,r_pinned_version,r_source_url,r_published_at,r_priority,r_first_task_id) VALUES('fixture/invalid','v1','v1','https://github.com/fixture/invalid',now(),101,$1)",[task]),/check constraint/);
 assert.deepEqual(await snap(),after);
}
