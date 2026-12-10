import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const load=p=>readFile(new URL(p,import.meta.url),'utf8');
const H='a'.repeat(64), R='b'.repeat(64);
export async function exerciseMcpLedgers(db,apply,workers){
 const q=async(s,p=[]) => (await db.query(s,p)).rows;
 // Synthetic scratch grants only; never connected to provider or live DB.
 const makeGrant=(key,op)=>q("INSERT INTO brain_authority_grants(grant_id,objective_id,actor,operation,resource,policy_sha,expires_at) VALUES($1,$1,'mcp:ultron',$2,$3,$4,now()+interval '1 hour')",[key,op,'sha256:'+H,H]);
 await makeGrant('scratch-local-seed','mcp.queue.submit');
 await makeGrant('scratch-provider-seed','github.issue.write');
 await q("INSERT INTO brain_mcp_mutations(action_key,fingerprint,operation,grant_id) VALUES('shared-key',$1,'mcp.queue.submit','scratch-local-seed')",[H]);
 await q("INSERT INTO brain_mcp_provider_writes(action_key,operation,fingerprint,resource_key,grant_id,profile_version,stop_version,status) VALUES('shared-key','github.issue.write',$1,$2,'scratch-provider-seed',1,1,'reconcile-required')",[H,R]);
 const snapshot=async()=>[await q('SELECT * FROM brain_mcp_mutations ORDER BY action_key'),await q('SELECT * FROM brain_mcp_provider_writes ORDER BY action_key')];
 const before=await snapshot();
 if(!process.env.WAVE1N_RED){
 const sql=await load('./wave1n-mcp-ledger.sql');
 await db.query('BEGIN');try{await db.query(sql);}finally{await db.query('ROLLBACK');}
 assert.deepEqual(await snapshot(),before);await apply(sql);
 }
 assert.equal((await q("SELECT count(*)::int n FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE' AND table_name IN ('brain_mcp_mutations','brain_mcp_provider_writes','brain_mcp_execution_ledger')"))[0].n,1);
 assert.deepEqual(await snapshot(),before);
 await assert.rejects(q("UPDATE brain_mcp_mutations SET fingerprint=$1",[R]),/immutable/);
 await assert.rejects(q("DELETE FROM brain_mcp_mutations"),/immutable/);
 // Use the exact application SQL CTEs, with only the two insert targets changed.
 const local=await load('../../../cloud/hatchable/lib/mcp-signed-mutation.js');
 const provider=await load('../../../cloud/hatchable/lib/mcp-provider-write.js');
 const passkey=await load('../../../cloud/hatchable/lib/owner-passkey-authorization.js');
 const extract=(s,n)=>{const match=s.match(new RegExp('const '+n+'=`([\\s\\S]*?)`;'));assert.ok(match);return match[1];};
 const localWrite=extract(local,'WRITE').replace('INSERT INTO brain_mcp_mutations(action_key,fingerprint,operation,grant_id)','INSERT INTO brain_mcp_execution_ledger(local_action_key,local_fingerprint,local_operation,local_grant_id)').replace('ON CONFLICT(action_key) DO NOTHING RETURNING action_key,operation,grant_id','ON CONFLICT(local_action_key) DO NOTHING RETURNING local_action_key AS action_key,local_operation AS operation,local_grant_id AS grant_id');
 const providerWrite=s=>s.replace('INSERT INTO brain_mcp_provider_writes(','INSERT INTO brain_mcp_execution_ledger(');
 const claim=providerWrite(extract(provider,'CLAIM'));
 assert.notEqual(claim,extract(provider,'CLAIM'));
 assert.notEqual(providerWrite(extract(passkey,'CLAIM')),extract(passkey,'CLAIM')); // source adapter coverage, not executed passkey proof
 const profile=(await q("SELECT version FROM brain_owner_autonomy_profile WHERE id=1"))[0];
 const stop=(await q("SELECT version FROM brain_runtime_control WHERE id=1"))[0];
 // Scope synthetic policy to the two fixture operations in disposable cluster.
 await q("UPDATE brain_owner_autonomy_profile SET preset='build',max_paid_cents=0,allowed_operations=$1::jsonb WHERE id=1",[JSON.stringify(['mcp.queue.submit','github.issue.write'])]);
 await q("UPDATE brain_runtime_control SET paused=false WHERE id=1");
 const expiry=new Date(Date.now()+3600000).toISOString();
 const lp=['scratch-local-claim',H,'mcp.queue.submit','repo.inspect',Number(profile.version),Number(stop.version),'scratch-local-claim-grant','sha256:'+H,H,expiry,null];
 const localRaces=await Promise.all(workers.map(c=>c.query(localWrite,lp)));
 assert.equal(localRaces.reduce((n,r)=>n+r.rowCount,0),1);
 assert.equal((await q("SELECT count(*)::int n FROM brain_tasks WHERE task_key='mcp:scratch-local-claim'"))[0].n,1);
 const pp=['scratch-provider-claim','github.issue.write',H,'scratch-provider-claim-grant','sha256:'+H,H,expiry,Number(profile.version),Number(stop.version),'c'.repeat(64)];
 const providerRaces=await Promise.all(workers.map(c=>c.query(claim,pp)));
 assert.equal(providerRaces.reduce((n,r)=>n+r.rowCount,0),1);
 const other=[...pp];other[0]='scratch-provider-other';other[3]='scratch-provider-other-grant';
 assert.equal((await db.query(claim,other)).rowCount,0);
 const moved=await db.query(extract(provider,'OBSERVE'),[pp[0],H,pp[3],JSON.stringify({synthetic:true})]);assert.equal(moved.rowCount,1);
 assert.equal((await db.query(extract(provider,'OBSERVE'),[pp[0],H,pp[3],JSON.stringify({synthetic:true})])).rowCount,0);
 assert.equal((await q("SELECT status FROM brain_mcp_provider_writes WHERE action_key=$1",[pp[0]]))[0].status,'observed');
 await assert.rejects(q("INSERT INTO brain_mcp_execution_ledger(local_action_key,local_fingerprint,local_operation,local_grant_id,resource_key) VALUES('mixed',$1,'mcp.queue.submit','scratch-local-seed',$2)",[H,R]),/check constraint|unique constraint/);
}
