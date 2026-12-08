import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {executeAdminSandboxOperation,validateAdminSandboxPlan} from '../src/admin-executor.mjs';
import {createAdminSandboxGitHubTransport} from '../src/admin-github-transport.mjs';
import {createPostgresAdminSandboxAdmission,ADMIN_SANDBOX_POLICY_SHA} from '../src/admin-sandbox-postgres-admission.mjs';

const repo='michaeljwilliams0123/Ultron.MW-Admin-Sandbox';
const now='2026-12-05T12:00:00Z',expiry='2026-12-05T12:04:00Z';
const plan=(id='forward',value=true,expiresAt=expiry)=>({schema:'ultron.admin.plan.v1',owner:'michaeljwilliams0123',
 repository:repo,operation:'repository.settings.update',params:{setting:'delete_branch_on_merge',value},
 expected:{value:!value},idempotencyKey:'admin:sandbox-'+id,expiresAt,maxCostCents:0});
const digest=(p,t=now)=>validateAdminSandboxPlan(p,t).planDigest;
const intent=(p,grantId='grant-test-0001',t=now)=>({schema:'ultron.admin.attempt.v1',repository:repo,
 operation:p.operation,idempotencyKey:p.idempotencyKey,planDigest:digest(p,t),grantId,
 installationId:123,precondition:p.expected,state:'reserved',observedAt:t});
const read=name=>readFile(new URL('../cloud/hatchable/migrations/'+name,import.meta.url),'utf8');
function adapter(responses){
 const calls=[];
 const services=createPostgresAdminSandboxAdmission({clock:()=>now,db:{query:async(sql,args)=>{
  calls.push({sql,args});
  const result=responses.shift();
  if(result instanceof Error)throw result;
  return {rows:result};
 }}});
 return {calls,services};
}
test('admission binds exact plan digest and policy to verified unconsumed grant',async()=>{
 const p=plan(),h=adapter([[{grantId:'grant-test-0001',expiresAt:expiry}]]);
 const grant=await h.services.authority.verify(p,digest(p));
 assert.equal(grant.planDigest,digest(p));
 assert.equal(grant.source,'owner-step-up-authorization');
 assert.deepEqual(h.calls[0].args,[p.idempotencyKey,'ultron:github:'+repo+':sha256:'+digest(p),ADMIN_SANDBOX_POLICY_SHA]);
 assert.match(h.calls[0].sql,/ch\.verified_at IS NOT NULL/);
 assert.match(h.calls[0].sql,/ch\.consumed_at IS NULL/);
 assert.match(h.calls[0].sql,/ch\.profile_version=a\.version AND ch\.stop_version=c\.version AND NOT c\.paused/);
 assert.match(h.calls[0].sql,/cap\.allow_admin_executor/);
 await assert.rejects(h.services.authority.verify(p,'0'.repeat(64)),/digest mismatch/);
 assert.equal(h.calls.length,1);
});
test('missing, ambiguous or expired grant never authorizes execution',async()=>{
 const p=plan();
 for(const rows of [[],[{grantId:'grant-test-0001',expiresAt:expiry},{grantId:'grant-test-0002',expiresAt:expiry}],
  [{grantId:'grant-test-0001',expiresAt:now}]]){
  await assert.rejects(adapter([rows]).services.authority.verify(p,digest(p)),/unavailable|ambiguous|expired/);
 }
});
test('reservation is exact and lost acknowledgment is not retryable',async()=>{
 const record=intent(plan()),h=adapter([[{key:record.idempotencyKey}],[{key:null}],new Error('connection lost')]);
 assert.deepEqual(await h.services.ledger.reserve(record),{created:true});
 assert.deepEqual(h.calls[0].args,[record.idempotencyKey,record.planDigest,record.grantId,123,false]);
 assert.match(h.calls[0].sql,/brain_reserve_admin_sandbox/);
 assert.deepEqual(await h.services.ledger.reserve(record),{created:false});
 await assert.rejects(h.services.ledger.reserve(record),/database outcome unavailable/);
 await assert.rejects(h.services.ledger.reserve({...record,repository:'michaeljwilliams0123/Ultron.MW'}),/invalid/);
 assert.equal(h.calls.length,3);
});
test('dispatch fence requires the exact consumed grant and reserved record',async()=>{
 const record=intent(plan()),h=adapter([[{key:record.idempotencyKey}],[]]);
 await h.services.ledger.assertDispatch(record);
 assert.match(h.calls[0].sql,/ch\.consumed_at IS NOT NULL AND t\.state='reserved'/);
 assert.deepEqual(h.calls[0].args,[record.idempotencyKey,'ultron:github:'+repo+':sha256:'+record.planDigest,
 ADMIN_SANDBOX_POLICY_SHA,record.planDigest,record.grantId,123,false]);
 await assert.rejects(h.services.ledger.assertDispatch(record),/authority lost/);
});
test('terminal receipt CAS does not invent completion when row absent',async()=>{
 const record=intent(plan()),h=adapter([[{key:record.idempotencyKey}],[]]);
 await h.services.ledger.mark({...record,state:'verified',dispatchStatus:200});
 assert.match(h.calls[0].sql,/AND state='reserved'/);
 assert.deepEqual(h.calls[0].args,[record.idempotencyKey,record.planDigest,record.grantId,123,false,'verified',200]);
 await assert.rejects(h.services.ledger.mark({...record,state:'verified',dispatchStatus:200}),/receipt unavailable/);
 await assert.rejects(h.services.ledger.mark({...record,state:'verified'}),/receipt invalid/);
 assert.equal(h.calls.length,2);
});
test('stop-state read fails closed on missing or invalid result',async()=>{
 const h=adapter([[{paused:false}],[{paused:true}],[],[{paused:'false'}]]);
 assert.deepEqual(await h.services.control.read(),{paused:false,revoked:false});
 assert.deepEqual(await h.services.control.read(),{paused:true,revoked:false});
 await assert.rejects(h.services.control.read(),/unavailable/);
 await assert.rejects(h.services.control.read(),/unavailable/);
});
test('migration is narrowly scoped and leaves enrollment and verification outside its authority',async()=>{
 const migration=await read('0060_admin_sandbox_admission.sql');
 assert.ok(migration.includes(ADMIN_SANDBOX_POLICY_SHA));
 assert.match(migration,/operation='repository.settings.update'\s+AND resource ~ '\^ultron:github:michaeljwilliams0123\/Ultron\[\.\]MW-Admin-Sandbox/);
 assert.match(migration,/UPDATE brain_admin_passkey_stepup_challenges SET consumed_at=clock_timestamp\(\)/);
 assert.match(migration,/FOR UPDATE OF ch FOR SHARE OF g,k,cap,a,c/);
 assert.doesNotMatch(migration,/SET verified_at\s*=|INSERT INTO brain_owner_passkeys|SECURITY DEFINER\s+AS|UPDATE brain_owner_autonomy_profile/i);
});
async function prepareDatabase(db){
 const key='adminsandboxcredential001';
 const hash='a'.repeat(64);
 const clock=()=>new Date().toISOString();
 for(const name of ['0008_admin_grants.sql','0010_runtime_stop.sql','0016_owner_autonomy_profile.sql',
  '0033_owner_passkey_authority.sql','0034_owner_passkey_enrollment.sql','0046_admin_passkey_stepup.sql',
  '0060_admin_sandbox_admission.sql','0060_admin_sandbox_admission.sql'])await db.exec(await read(name));
 await db.query("UPDATE brain_owner_autonomy_profile SET preset='release' WHERE id=1");
 const version=(await db.query('SELECT version FROM brain_owner_autonomy_profile WHERE id=1')).rows[0].version;
 const grant=async(id,objective,operation,resource,policy)=>db.query(
  "INSERT INTO brain_authority_grants(grant_id,objective_id,actor,operation,resource,policy_sha,expires_at) VALUES($1,$2,'mcp:ultron',$3,$4,$5,now()+interval '4 minutes')",
  [id,objective,operation,resource,policy]);
 await grant('enroll-sandbox-test','test-enroll','owner.passkey.enroll','owner-passkey:'+key,hash);
 await db.query('INSERT INTO brain_owner_passkeys(credential_id,public_key_spki,label,enrollment_key,enrollment_fingerprint,enrolled_grant_id) VALUES($1,$2,$3,$4,$5,$6)',
  [key,'A'.repeat(100),'test-only','sandbox-test-enroll',hash,'enroll-sandbox-test']);
 await grant('enable-sandbox-test','test-enable','owner.admin.passkey.enable',
  'owner-passkey:'+key+':admin=true:vault=false:events=false',hash);
 await db.query("INSERT INTO brain_admin_passkey_capabilities(credential_id,allow_admin_executor,approval_grant_id,approved_until) VALUES($1,TRUE,'enable-sandbox-test',now()+interval '3 minutes')",[key]);
 const prepare=async(id,value,verified=true,operation='repository.settings.update',target=repo,policy=ADMIN_SANDBOX_POLICY_SHA)=>{
  const p=plan(id,value,new Date(Date.now()+120000).toISOString()),d=digest(p,clock());
  const gid='admin-test-'+id,resource='ultron:github:'+target+':sha256:'+d;
  await grant(gid,p.idempotencyKey,operation,resource,policy);
  const stop=(await db.query('SELECT version FROM brain_runtime_control WHERE id=1')).rows[0].version;
  const cid='admin-stepup-test-'+id;
  const challenge=Buffer.from(id.padEnd(32,'x')).toString('base64url');
  await db.query("INSERT INTO brain_admin_passkey_stepup_challenges(challenge_id,challenge,credential_id,owner_grant_id,actor,operation,resource,policy_sha,profile_version,stop_version,expires_at) VALUES($1,$2,$3,$4,'mcp:ultron',$5,$6,$7,$8,$9,now()+interval '2 minutes')",
   [cid,challenge,key,gid,operation,resource,policy,version,stop]);
  // Test fixture only: simulate a trusted assertion verifier's persisted result.
  if(verified)await db.query('UPDATE brain_admin_passkey_stepup_challenges SET verified_at=now() WHERE challenge_id=$1',[cid]);
  return {p,r:intent(p,gid,clock()),cid};
 };
 return {prepare,clock,hash};
}

test('PostgreSQL admission and receipt lifecycle (synthetic preverified grants, no live provider)',async()=>{
 const {PGlite}=await import('@electric-sql/pglite');
 const db=new PGlite();
 try{
  const {prepare,clock,hash}=await prepareDatabase(db);
  const svc=createPostgresAdminSandboxAdmission({db,clock});
  const f=await prepare('forward',true);
  const auth=await svc.authority.verify(f.p,f.r.planDigest);
  assert.equal(auth.grantId,f.r.grantId);
  assert.deepEqual(await svc.ledger.reserve(f.r),{created:true});
  assert.deepEqual(await svc.ledger.reserve(f.r),{created:false});
  const overlap=await prepare('overlap',true);
  assert.deepEqual(await svc.ledger.reserve(overlap.r),{created:false});
  assert.equal((await db.query('SELECT consumed_at FROM brain_admin_passkey_stepup_challenges WHERE challenge_id=$1',[overlap.cid])).rows[0].consumed_at,null);
  await assert.rejects(svc.ledger.assertDispatch(overlap.r),/authority lost/);
  const second=createPostgresAdminSandboxAdmission({db,clock});
  const claims=await Promise.allSettled([svc.ledger.assertDispatch(f.r),second.ledger.assertDispatch(f.r)]);
  assert.equal(claims.filter(x=>x.status==='fulfilled').length,1);
  assert.equal(claims.filter(x=>x.status==='rejected'&&/authority lost/.test(x.reason.message)).length,1);
  await assert.rejects(second.ledger.assertDispatch(f.r),/authority lost/);
  await assert.rejects(second.ledger.mark({...f.r,state:'aborted-before-dispatch'}),/unavailable|invalid/);
  const claimed=(await db.query('SELECT dispatch_claimed_at FROM brain_admin_sandbox_attempts WHERE idempotency_key=$1',[f.r.idempotencyKey])).rows[0];
  assert.ok(claimed.dispatch_claimed_at);
  await svc.ledger.mark({...f.r,state:'verified',dispatchStatus:200});
  await assert.rejects(svc.ledger.mark({...f.r,state:'verified',dispatchStatus:200}),/receipt unavailable/);
  await assert.rejects(db.query('DELETE FROM brain_admin_sandbox_attempts WHERE idempotency_key=$1',[f.r.idempotencyKey]),/immutable/);
  const inverse=await prepare('inverse',false);
  assert.deepEqual(await svc.ledger.reserve(inverse.r),{created:true});
  await svc.ledger.assertDispatch(inverse.r);
  await svc.ledger.mark({...inverse.r,state:'verified',dispatchStatus:200});
  const unverified=await prepare('unverified',true,false);
  await assert.rejects(svc.authority.verify(unverified.p,unverified.r.planDigest),/unavailable/);
  assert.deepEqual(await svc.ledger.reserve(unverified.r),{created:false});
  // Original primary scope remains valid, but cannot be used in this adapter.
  const primary=await prepare('primary',true,true,'actions.disable','michaeljwilliams0123/Ultron.MW',hash);
  assert.deepEqual(await svc.ledger.reserve(primary.r),{created:false});
  await assert.rejects(prepare('bad-op',true,true,'actions.disable'),/check constraint/);
  await assert.rejects(prepare('bad-policy',true,true,'repository.settings.update',repo,hash),/check constraint/);
  const aborted=await prepare('aborted',true);
  assert.deepEqual(await svc.ledger.reserve(aborted.r),{created:true});
  await assert.rejects(svc.ledger.mark({...aborted.r,state:'aborted-before-dispatch',dispatchStatus:200}),/receipt invalid/);
  await svc.ledger.mark({...aborted.r,state:'aborted-before-dispatch'});
  const abortedProof=(await db.query(
   'SELECT state,dispatch_status FROM brain_admin_sandbox_attempts WHERE idempotency_key=$1',
   [aborted.r.idempotencyKey])).rows[0];
  assert.deepEqual(abortedProof,{state:'aborted-before-dispatch',dispatch_status:null});
  const consumed=(await db.query(
   'SELECT consumed_at FROM brain_admin_passkey_stepup_challenges WHERE challenge_id=$1',[aborted.cid])).rows[0];
  assert.ok(consumed.consumed_at);
  assert.deepEqual(await svc.ledger.reserve(aborted.r),{created:false});
  await assert.rejects(svc.ledger.mark({...aborted.r,state:'verified',dispatchStatus:200}),/receipt unavailable/);
  // A separate, authorized attempt may now reserve the slot.
  const hold=await prepare('hold',true);
  assert.deepEqual(await svc.ledger.reserve(hold.r),{created:true});
  await db.query('UPDATE brain_runtime_control SET paused=TRUE,version=version+1 WHERE id=1');
  await assert.rejects(svc.ledger.assertDispatch(hold.r),/authority lost/);
  await svc.ledger.mark({...hold.r,state:'reconcile-required'});
  await db.query('UPDATE brain_runtime_control SET paused=FALSE,version=version+1 WHERE id=1');
  const afterResume=await prepare('resumed-blocked',true);
  assert.ok(await svc.authority.verify(afterResume.p,afterResume.r.planDigest));
  assert.deepEqual(await svc.ledger.reserve(afterResume.r),{created:false});
  assert.equal((await db.query('SELECT consumed_at FROM brain_admin_passkey_stepup_challenges WHERE challenge_id=$1',[afterResume.cid])).rows[0].consumed_at,null);
  const records=(await db.query('SELECT state,expected_value FROM brain_admin_sandbox_attempts ORDER BY idempotency_key')).rows;
  assert.equal(records.filter(r=>r.state==='verified').length,2);
  assert.equal(records.filter(r=>r.state==='reconcile-required').length,1);
 }finally{await db.close();}
});


for(const acknowledged of [true,false]){
 test('durable sandbox fence survives '+(acknowledged?'acknowledged write with failed readback':'committed write with lost acknowledgment'),async()=>{
  const {PGlite}=await import('@electric-sql/pglite');
  const db=new PGlite();
  try{
   const {prepare,clock}=await prepareDatabase(db);
   const first=await prepare('uncertain',true);
   const next=await prepare('next-grant',false);
   let setting=false, writes=0;
   let readbackUnavailable=true;
   const github=createAdminSandboxGitHubTransport({
    getToken:async()=>({token:'fixture-only'}),
    fetchImpl:async(url,request)=>{
     assert.equal(url,'https://api.github.com/repos/'+repo);
     if(request.method==='PATCH'){
      writes++;
      setting=JSON.parse(request.body).delete_branch_on_merge;
      if(!acknowledged)throw Error('provider response lost after commit');
      return {ok:true,status:200};
     }
     assert.equal(request.method,'GET');
     if(writes&&readbackUnavailable)throw Error('provider readback unavailable');
     return {ok:true,status:200,json:async()=>({
      id:1475989901,full_name:repo,delete_branch_on_merge:setting,
     })};
    },
   });
   const compose=()=>({...createPostgresAdminSandboxAdmission({db,clock}),clock,github,
    identity:{read:async()=>({
     source:'github-installation-token-readback',verified:true,principal:'admin-app',
     repository:repo,repositoryId:1475989901,installationId:123,actorRef:'github-app:admin-sandbox',
     expiresAt:first.p.expiresAt,permissions:{metadata:'read',administration:'write'},
    })},
   });
   const result=await executeAdminSandboxOperation(first.p,compose());
   assert.equal(result.state,'reconcile-required');
   assert.equal(result.reason,acknowledged?'write-acknowledged-readback-unavailable':'write-outcome-unknown');

   // Independent DB and provider observations, not the executor's return value.
   const readAttempt=async()=>(await db.query(
    'SELECT state,dispatch_status,plan_digest,grant_id FROM brain_admin_sandbox_attempts WHERE idempotency_key=$1',
    [first.r.idempotencyKey])).rows[0];
   const receipt={state:'reconcile-required',dispatch_status:acknowledged?200:null,
    plan_digest:first.r.planDigest,grant_id:first.r.grantId};
   assert.deepEqual(await readAttempt(),receipt);
   assert.equal(writes,1);
   readbackUnavailable=false;
   const observed=await github.request('GET','/repos/'+repo);
   assert.equal(observed.delete_branch_on_merge,true);

   // Fresh adapters must honor the stored fence even after the provider is readable.
   await assert.rejects(executeAdminSandboxOperation(first.p,compose()),/step-up unavailable/);
   const denied=await executeAdminSandboxOperation(next.p,compose());
   assert.equal(denied.reason,'duplicate-or-unknown-attempt');
   assert.equal(writes,1);
   assert.deepEqual(await readAttempt(),receipt);
   const challenges=(await db.query(
    'SELECT challenge_id,consumed_at FROM brain_admin_passkey_stepup_challenges WHERE challenge_id IN ($1,$2)',
    [first.cid,next.cid])).rows;
   assert.ok(challenges.find(r=>r.challenge_id===first.cid)?.consumed_at);
   assert.equal(challenges.find(r=>r.challenge_id===next.cid)?.consumed_at,null);
  }finally{await db.close();}
 });
}

test('lost durable dispatch claim acknowledgment blocks both dispatch and pre-send release',async()=>{
 const {PGlite}=await import('@electric-sql/pglite');
 const db=new PGlite();
 try{
  const {prepare,clock}=await prepareDatabase(db);
  const first=await prepare('claim-lost',true);
  const next=await prepare('claim-next',true);
  let writes=0, dropped=0;
  const wrapper={query:async(statement,args)=>{
   const result=await db.query(statement,args);
   if(statement.startsWith('UPDATE brain_admin_sandbox_attempts t SET dispatch_claimed_at=')){
    dropped++;
    throw Error('fixture: committed claim response lost');
   }
   return result;
  }};
  const compose=database=>({...createPostgresAdminSandboxAdmission({db:database,clock}),clock,
   identity:{read:async()=>({source:'github-installation-token-readback',verified:true,principal:'admin-app',
    repository:repo,repositoryId:1475989901,installationId:123,actorRef:'github-app:admin-sandbox',
    expiresAt:first.p.expiresAt,permissions:{metadata:'read',administration:'write'}})},
   github:{request:async(method)=>{if(method==='PATCH')writes++;return {id:1475989901,full_name:repo,delete_branch_on_merge:false};}}});
  const outcome=await executeAdminSandboxOperation(first.p,compose(wrapper));
  assert.equal(outcome.state,'reconcile-required');
  assert.equal(outcome.reason,'sandbox-dispatch-claim-unavailable');
  assert.equal(dropped,1);
  assert.equal(writes,0);
  const row=(await db.query('SELECT state,dispatch_claimed_at,dispatch_status FROM brain_admin_sandbox_attempts WHERE idempotency_key=$1',[first.r.idempotencyKey])).rows[0];
  assert.equal(row.state,'reserved');
  assert.ok(row.dispatch_claimed_at);
  assert.equal(row.dispatch_status,null);
  const fresh=compose(db);
  await assert.rejects(fresh.ledger.assertDispatch(first.r),/authority lost/);
  await assert.rejects(fresh.ledger.mark({...first.r,state:'aborted-before-dispatch'}),/unavailable|invalid/);
  assert.equal((await executeAdminSandboxOperation(next.p,fresh)).reason,'duplicate-or-unknown-attempt');
  assert.equal(writes,0);
  assert.equal((await db.query('SELECT consumed_at FROM brain_admin_passkey_stepup_challenges WHERE challenge_id=$1',[next.cid])).rows[0].consumed_at,null);
 }finally{await db.close();}
});


test('acknowledged reconciliation persists durable evidence, holds negative reads, and blocks replay',async()=>{
 const {PGlite}=await import('@electric-sql/pglite');
 const {reconcileAdminSandboxAttempt}=await import('../src/admin-executor.mjs');
 const db=new PGlite();
 try{
  const {prepare,clock}=await prepareDatabase(db);
  const first=await prepare('reconcile-pglite',true);
  const second=await prepare('reconcile-next',false);
  let setting=false;
  const makeServices=(database,readbackFails=false)=>{let sent=false;return ({
   ...createPostgresAdminSandboxAdmission({db:database,clock}),clock,
   identity:{read:async()=>({
    source:'github-installation-token-readback',verified:true,principal:'admin-app',
    repository:repo,repositoryId:1475989901,installationId:123,actorRef:'github-app:admin-sandbox',
    expiresAt:new Date(Date.now()+180000).toISOString(),permissions:{metadata:'read',administration:'write'}
   })},
   github:{request:async(method)=>{
    if(method==='PATCH'){setting=!setting;sent=true;return {status:200};}
    if(readbackFails&&sent)throw Error('readback unavailable');
    return {id:1475989901,full_name:repo,delete_branch_on_merge:setting};
   }}
  });};
  const outcome=await executeAdminSandboxOperation(first.p,makeServices(db,true));
  assert.equal(outcome.state,'reconcile-required');
  assert.equal(outcome.reason,'write-acknowledged-readback-unavailable');

  // Negative readback (provider still false) records evidence but keeps slot occupied.
  setting=false;
  const neg=await reconcileAdminSandboxAttempt(first.r,makeServices(db));
  assert.equal(neg.state,'reconcile-required');
  assert.equal(neg.resolved,false);
  assert.equal((await db.query('SELECT state FROM brain_admin_sandbox_attempts WHERE idempotency_key=$1',[first.r.idempotencyKey])).rows[0].state,'reconcile-required');
  setting=true;
  assert.equal((await executeAdminSandboxOperation(second.p,makeServices(db))).reason,'duplicate-or-unknown-attempt');

  // Wrong installation identity and runtime pause are rejected before clearing slot.
  await assert.rejects(reconcileAdminSandboxAttempt({...first.r,installationId:999},makeServices(db)),/installation identity mismatch/);


  // Simulated restart (fresh adapter) observes setting=true and atomically resolves once.
  setting=true;
  const pos=await reconcileAdminSandboxAttempt(first.r,makeServices(db));
  assert.equal(pos.state,'reconciled-verified');
  assert.equal(pos.resolved,true);
  const row=(await db.query('SELECT state,reconciled_at,reconcile_evidence_digest FROM brain_admin_sandbox_attempts WHERE idempotency_key=$1',[first.r.idempotencyKey])).rows[0];
  assert.equal(row.state,'reconciled-verified');
  assert.ok(row.reconciled_at);
  assert.equal(row.reconcile_evidence_digest,pos.evidenceDigest);

  // Duplicate resolution and tampering with reconciliation history are rejected.
  await assert.rejects(reconcileAdminSandboxAttempt(first.r,makeServices(db)),/already resolved/);
  await assert.rejects(db.query('DELETE FROM brain_admin_sandbox_reconciliations'),/immutable/);
  await assert.rejects(db.query("UPDATE brain_admin_sandbox_attempts SET state='reserved' WHERE idempotency_key=$1",[first.r.idempotencyKey]),/immutable/);
  assert.equal((await db.query('SELECT count(*)::int AS c FROM brain_admin_sandbox_reconciliations WHERE idempotency_key=$1',[first.r.idempotencyKey])).rows[0].c,2);

  // Original grant remains unreplayable, while a separately authorized inverse can now proceed.
  await assert.rejects(executeAdminSandboxOperation(first.p,makeServices(db)),/step-up unavailable/);
  const nextOutcome=await executeAdminSandboxOperation(second.p,makeServices(db,true));
  assert.equal(nextOutcome.state,'reconcile-required');
  // Reconcile the second attempt after restoring setting=false.
  setting=false;
  const secondPos=await reconcileAdminSandboxAttempt(second.r,makeServices(db));
  assert.equal(secondPos.state,'reconciled-verified');
  const third=await prepare('reconcile-stop',true);
  assert.equal((await executeAdminSandboxOperation(third.p,makeServices(db,true))).state,'reconcile-required');
  await db.query('UPDATE brain_runtime_control SET paused=TRUE,version=version+1 WHERE id=1');
  await assert.rejects(reconcileAdminSandboxAttempt(third.r,makeServices(db)),/paused or revoked/);
  await db.query('UPDATE brain_runtime_control SET paused=FALSE,version=version+1 WHERE id=1');
  await assert.rejects(reconcileAdminSandboxAttempt(third.r,makeServices(db)),/unavailable/);
  assert.equal((await db.query('SELECT state FROM brain_admin_sandbox_attempts WHERE idempotency_key=$1',[third.r.idempotencyKey])).rows[0].state,'reconcile-required');
 }finally{await db.close();}
});

test('active or unattributed dispatch cannot release the execution slot on matching readback',async()=>{
 const {PGlite}=await import('@electric-sql/pglite');
 const {reconcileAdminSandboxAttempt}=await import('../src/admin-executor.mjs');
 const db=new PGlite();
 try{
  const {prepare,clock}=await prepareDatabase(db);
  const first=await prepare('claim-active',true);
  const next=await prepare('claim-other',false);
  const svc=createPostgresAdminSandboxAdmission({db,clock});
  assert.deepEqual(await svc.ledger.reserve(first.r),{created:true});
  await svc.ledger.assertDispatch(first.r);
  const services={...svc,clock,identity:{read:async()=>({
    source:'github-installation-token-readback',verified:true,principal:'admin-app',
    repository:repo,repositoryId:1475989901,installationId:123,actorRef:'github-app:admin-sandbox',
    expiresAt:first.p.expiresAt,permissions:{metadata:'read',administration:'write'}
   })},github:{request:async(method)=>{assert.equal(method,'GET');return {id:1475989901,full_name:repo,delete_branch_on_merge:true};}}};
  await assert.rejects(reconcileAdminSandboxAttempt(first.r,services),/unavailable/);
  assert.deepEqual(await svc.ledger.reserve(next.r),{created:false});
  assert.equal((await db.query('SELECT state FROM brain_admin_sandbox_attempts WHERE idempotency_key=$1',[first.r.idempotencyKey])).rows[0].state,'reserved');
  await svc.ledger.mark({...first.r,state:'reconcile-required'});
  const result=await reconcileAdminSandboxAttempt(first.r,services);
  assert.equal(result.resolved,false);
  assert.deepEqual(await svc.ledger.reserve(next.r),{created:false});
  assert.equal((await db.query('SELECT state FROM brain_admin_sandbox_attempts WHERE idempotency_key=$1',[first.r.idempotencyKey])).rows[0].state,'reconcile-required');
  await assert.rejects(db.query("UPDATE brain_admin_sandbox_attempts SET state='reconciled-verified',reconciled_at=clock_timestamp(),reconcile_evidence_digest=$2 WHERE idempotency_key=$1",[first.r.idempotencyKey,'c'.repeat(64)]),/immutable|evidence/);
 }finally{await db.close();}
});
test('bound executor dispatch is atomic, one-shot and preserves losing reservations',async()=>{
 const {PGlite}=await import('@electric-sql/pglite');
 const db=new PGlite();
 try {
  const {prepare,clock}=await prepareDatabase(db);
  await db.exec(await read('0062_admin_sandbox_executor_binding.sql'));
  const f=await prepare('bound-forward',true);
  const svc=createPostgresAdminSandboxAdmission({db,clock});
  assert.deepEqual(await svc.ledger.reserve(f.r),{created:true});
  const identity={schema:'ultron.admin-sandbox-executor-identity.v1',sha:'a'.repeat(40),
   workflowRunId:12345,workflowAttempt:1,tokenIdDigest:'b'.repeat(64),
   expiresAt:Math.floor(Date.now()/1000)+120,authorizesExecution:false,providerWrites:0};
  const bound=createPostgresAdminSandboxAdmission({db,clock,executorIdentity:identity});
  const competing=createPostgresAdminSandboxAdmission({db,clock,executorIdentity:{...identity,workflowRunId:12346,tokenIdDigest:'c'.repeat(64)}});
  const results=await Promise.allSettled([bound.ledger.assertDispatch(f.r),competing.ledger.assertDispatch(f.r)]);
  assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
  assert.equal(results.filter(x=>x.status==='rejected').length,1);
  const receipts=(await db.query('SELECT idempotency_key,workflow_run_id,token_id_digest FROM brain_admin_sandbox_executor_bindings')).rows;
  assert.equal(receipts.length,1);
  assert.equal(receipts[0].idempotency_key,f.r.idempotencyKey);
  const winner=Number(receipts[0].workflow_run_id)===identity.workflowRunId?identity:{...identity,workflowRunId:12346,tokenIdDigest:'c'.repeat(64)};
  await assert.rejects(db.query('DELETE FROM brain_admin_sandbox_executor_bindings'),/immutable/);
  await svc.ledger.mark({...f.r,state:'verified',dispatchStatus:200});
  const next=await prepare('bound-next',false);
  assert.deepEqual(await svc.ledger.reserve(next.r),{created:true});
  for(const denied of [winner,{...winner,workflowRunId:54321},{...winner,tokenIdDigest:'d'.repeat(64)},{...winner,workflowRunId:54321,tokenIdDigest:'d'.repeat(64),expiresAt:Math.floor(Date.now()/1000)-1}]){
   await assert.rejects(createPostgresAdminSandboxAdmission({db,clock,executorIdentity:denied}).ledger.assertDispatch(next.r),/authority lost|identity invalid/);
  }
  assert.equal((await db.query('SELECT dispatch_claimed_at FROM brain_admin_sandbox_attempts WHERE idempotency_key=$1',[next.r.idempotencyKey])).rows[0].dispatch_claimed_at,null);
  assert.equal((await db.query('SELECT count(*)::int AS count FROM brain_admin_sandbox_executor_bindings')).rows[0].count,1);
 }finally{await db.close()}
});
test('server-issued exact-intent ticket gates atomic bound dispatch and cannot be replayed',async()=>{
 const {PGlite}=await import('@electric-sql/pglite');
 const db=new PGlite();
 try{
  const {prepare,clock}=await prepareDatabase(db);
  await db.exec(await read('0062_admin_sandbox_executor_binding.sql'));
  await db.exec(await read('0063_admin_sandbox_intent_tickets.sql'));
  const {createAdminSandboxIntentTickets}=await import('../cloud/hatchable/lib/admin-sandbox-intent-tickets.js');
  const tickets=createAdminSandboxIntentTickets({db,clock});
  const f=await prepare('ticket-forward',true);
  const unverified=await prepare('ticket-unverified',true,false);
  const identity={schema:'ultron.admin-sandbox-executor-identity.v1',sha:'a'.repeat(40),workflowRunId:12345,
   workflowAttempt:1,tokenIdDigest:'b'.repeat(64),expiresAt:Math.floor(Date.now()/1000)+120,
   authorizesExecution:false,providerWrites:0};
  await assert.rejects(tickets.issue(unverified.r,identity),/unavailable/);
  await assert.rejects(tickets.issue(f.r,{...identity,expiresAt:Math.floor(Date.now()/1000)-1}),/unavailable/);
  await assert.rejects(tickets.issue({...f.r,planDigest:'0'.repeat(64)},identity),/unavailable/);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM brain_admin_sandbox_intent_tickets')).rows[0].n,0);
  const ticket=await tickets.issue(f.r,identity);
  assert.match(ticket,/^[a-f0-9]{64}$/);
  await assert.rejects(tickets.issue(f.r,identity),/unavailable/);
  const another=await prepare('ticket-other',true);
  await assert.rejects(tickets.issue(another.r,identity),/unavailable/);
  assert.equal((await db.query('SELECT consumed_at FROM brain_admin_passkey_stepup_challenges WHERE challenge_id=$1',[f.cid])).rows[0].consumed_at,null);
  const svc=createPostgresAdminSandboxAdmission({db,clock});
  assert.deepEqual(await svc.ledger.reserve(f.r),{created:true});
  for(const [record,id,secret] of [
   [{...f.r,planDigest:'0'.repeat(64)},identity,ticket],
   [f.r,{...identity,workflowRunId:12346},ticket],
   [f.r,{...identity,sha:'c'.repeat(40)},ticket],
   [f.r,{...identity,tokenIdDigest:'e'.repeat(64)},ticket],
   [{...f.r,installationId:999},identity,ticket],
   [{...f.r,precondition:{value:true}},identity,ticket],
   [f.r,identity,'0'.repeat(64)]
  ])await assert.rejects(tickets.claim(record,id,secret),/unavailable/);
  assert.equal((await db.query('SELECT dispatch_claimed_at FROM brain_admin_sandbox_attempts WHERE idempotency_key=$1',[f.r.idempotencyKey])).rows[0].dispatch_claimed_at,null);
  const race=await Promise.allSettled([tickets.claim(f.r,identity,ticket),tickets.claim(f.r,identity,ticket)]);
  assert.equal(race.filter(x=>x.status==='fulfilled').length,1);
  assert.equal(race.filter(x=>x.status==='rejected').length,1);
  const persisted=(await db.query('SELECT ticket_digest,consumed_at FROM brain_admin_sandbox_intent_tickets')).rows;
  assert.equal(persisted.length,1);assert.notEqual(persisted[0].ticket_digest,ticket);assert.ok(persisted[0].consumed_at);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM brain_admin_sandbox_executor_bindings')).rows[0].n,1);
  await assert.rejects(db.query('DELETE FROM brain_admin_sandbox_intent_tickets'),/immutable/);
  await svc.ledger.mark({...f.r,state:'verified',dispatchStatus:200});
  const next=await prepare('ticket-next',false);
  const second={...identity,workflowRunId:12347,tokenIdDigest:'d'.repeat(64)};
  const nextTicket=await tickets.issue(next.r,second);
  assert.deepEqual(await svc.ledger.reserve(next.r),{created:true});
  await assert.rejects(tickets.claim(next.r,second,ticket),/unavailable/);
  await db.query('UPDATE brain_runtime_control SET paused=TRUE,version=version+1 WHERE id=1');
  await assert.rejects(tickets.claim(next.r,second,nextTicket),/unavailable/);
  assert.equal((await db.query('SELECT consumed_at FROM brain_admin_sandbox_intent_tickets WHERE idempotency_key=$1',[next.r.idempotencyKey])).rows[0].consumed_at,null);
 }finally{await db.close()}
});
test('0060 uses only project-scoped constraint discovery supported by Hatchable',async()=>{
 const sql=await read('0060_admin_sandbox_admission.sql');
 assert.doesNotMatch(sql,/\b(?:pg_constraint|pg_attribute|pg_catalog)\b/i);
});
