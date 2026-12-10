import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {applyBrowserWrite} from '../../../cloud/hatchable/lib/browser-write-acceptance.js';
const SHA='a'.repeat(40),actor='michaeljwilliams0123';
const identity={actor,sha:SHA,event:'issues'};
const body={schema:'ultron.browser-write.v1',phase:'submit',objectiveId:'browser-wave1m-fixture-001',sourceSha:SHA,marker:'Ultron-Wave1M-001',issueNumber:350};
const adapter=db=>({query(sql,params){
 if(sql.includes('INSERT INTO browser_acceptance_effects(')){
  sql=sql.replace('INSERT INTO browser_acceptance_effects(','INSERT INTO brain_readback_oracle_events(browser_id,browser_created_at,')
  .replace('objective_key,source_sha,approval_issue,request_digest,marker,actor','browser_objective,browser_source_sha,browser_approval_issue,browser_request_digest,browser_marker,browser_actor')
  .replace('VALUES($1','VALUES(nextval(\'browser_acceptance_effects_id_seq\'),now(),$1')
  .replace('ON CONFLICT(objective_key)','ON CONFLICT(browser_objective)')
  .replace('RETURNING id','RETURNING browser_id AS id');
 }
 return db.query(sql,params);
}});
export async function exerciseBrowser(db,apply,workers){
 const q=async(s,p=[]) => (await db.query(s,p)).rows;
 const original=await applyBrowserWrite({db,body,identity});assert.equal(original.ok,true);
 const snapshot=()=>q('SELECT * FROM browser_acceptance_effects ORDER BY id');
 const before=await snapshot();
 if(!process.env.WAVE1M_RED){
 const sql=await readFile(new URL('./wave1m-browser-evidence.sql',import.meta.url),'utf8');
 await db.query('BEGIN');try{await db.query(sql);}finally{await db.query('ROLLBACK');}
 assert.deepEqual(await snapshot(),before);await apply(sql);
 }
 assert.equal((await q("SELECT count(*)::int n FROM information_schema.tables WHERE table_schema='public' AND table_name='browser_acceptance_effects' AND table_type='BASE TABLE'"))[0].n,0);
 assert.deepEqual(await snapshot(),before);
 const repeated=await applyBrowserWrite({db:adapter(db),body,identity});assert.equal(repeated.receiptId,original.receiptId);assert.equal(repeated.reused,true);
 const next={...body,objectiveId:'browser-wave1m-fixture-002'};
 const race=await Promise.all(workers.map(db=>applyBrowserWrite({db:adapter(db),body:next,identity})));
 assert.ok(race.every(r=>r.ok&&r.effectCount===1));
 assert.equal(race.filter(r=>!r.reused).length,1);
 assert.equal(new Set(race.map(r=>r.receiptId)).size,1);
 assert.ok(race[0].receiptId>original.receiptId);
 assert.equal((await applyBrowserWrite({db:adapter(db),body:{...next,marker:'ChangedMarker'},identity})).status,409);
 assert.equal((await applyBrowserWrite({db:adapter(db),body:next,identity:{...identity,actor:'wrong'}})).status,403);
 let writes=0;const uncertain={async query(sql,p){const r=await adapter(db).query(sql,p);if(sql.includes('INSERT INTO browser_acceptance_effects')){writes++;throw Error('lost-ack');}return r;}};
 assert.equal((await applyBrowserWrite({db:uncertain,body:{...body,objectiveId:'browser-wave1m-fixture-003'},identity})).ok,true);assert.equal(writes,1);
 assert.equal((await snapshot()).length,3);
 await assert.rejects(q('UPDATE browser_acceptance_effects SET marker=$1 WHERE objective_key=$2',['Other',body.objectiveId]),/immutable/);
 await assert.rejects(q('DELETE FROM browser_acceptance_effects WHERE objective_key=$1',[body.objectiveId]),/immutable/);
 await assert.rejects(q("INSERT INTO brain_readback_oracle_events(browser_id,browser_objective,browser_source_sha,browser_approval_issue,browser_request_digest,browser_marker,browser_actor,browser_created_at,attempt_id) VALUES(999,'browser-fixture-mixed',$1,350,$2,'Marker',$3,now(),'mixed-attempt')",[SHA,'b'.repeat(64),actor]),/check constraint/);
}
