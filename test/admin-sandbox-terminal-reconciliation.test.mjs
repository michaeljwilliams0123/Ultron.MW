import test from 'node:test';
import assert from 'node:assert/strict';
import {executeAdminSandboxOperation,reconcileAdminSandboxAttempt,validateAdminSandboxPlan} from '../src/admin-executor.mjs';
import {createPostgresAdminSandboxAdmission} from '../src/admin-sandbox-postgres-admission.mjs';

const repository='michaeljwilliams0123/Ultron.MW-Admin-Sandbox';
const now='2026-12-07T12:00:00.000Z', expiresAt='2026-12-07T12:05:00.000Z';
const plan={schema:'ultron.admin.plan.v1',owner:'michaeljwilliams0123',
 repository,operation:'repository.settings.update',params:{setting:'delete_branch_on_merge',value:true},
 expected:{value:false},idempotencyKey:'admin:sandbox-reconcile-unit',expiresAt,maxCostCents:0};
const {planDigest}=validateAdminSandboxPlan(plan,now);
const baseAttempt={schema:'ultron.admin.attempt.v1',repository,operation:'repository.settings.update',
 idempotencyKey:plan.idempotencyKey,planDigest,grantId:'grant-reconcile-1',
 installationId:123,precondition:{value:false},createdAt:'2026-12-07T11:59:00.000Z',
 dispatchClaimedAt:'2026-12-07T11:59:10.000Z'};

function services({clockTime=now,identityExpiresAt=expiresAt,paused=false,revoked=false,installationId=123,
 repoId=1475989901,repoName=repository,observedSetting=true,observedAt=undefined,
 alreadyResolved=false,attributed=true}={}){
 const persisted=[];
 let resolved=alreadyResolved, reads=0;
 return {
  persisted,
  reads:()=>reads,
  services:{
   clock:()=>clockTime,
   control:{read:async()=>({paused,revoked})},
   identity:{read:async()=>({source:'github-installation-token-readback',verified:true,principal:'admin-app',
    repository,repositoryId:1475989901,installationId,actorRef:'github-app:admin-sandbox',
    expiresAt:identityExpiresAt,permissions:{metadata:'read',administration:'write'}})},
   github:{request:async(method,path)=>{
    assert.equal(method,'GET');
    assert.equal(path,'/repos/'+repository);
    reads++;
    return {id:repoId,full_name:repoName,delete_branch_on_merge:observedSetting,
     ...(observedAt===undefined?{}:{observedAt})};
   }},
   ledger:{reconcile:async(record)=>{
    if(resolved)throw Error('Admin sandbox reconciliation unavailable or already resolved');
    const outcome=record.observedValue!==record.targetValue?'held-negative-readback':attributed?'reconciled-verified':'held-unattributed-readback';
    if(outcome==='reconciled-verified')resolved=true;
    const id='reconcile:00000000-0000-4000-8000-00000000000'+(persisted.length+1);
    persisted.push({...record,outcome,reconciliationId:id});
    return {outcome,reconciliationId:id,evidenceDigest:record.evidenceDigest};
   }}
  }
 };
}

test('reconcile resolves acknowledged attempt once and rejects duplicate resolution',async()=>{
 const h=services({observedSetting:true});
 const first=await reconcileAdminSandboxAttempt(baseAttempt,h.services);
 assert.equal(first.state,'reconciled-verified');
 assert.equal(first.resolved,true);
 assert.equal(first.observedValue,true);
 assert.match(first.evidenceDigest,/^[a-f0-9]{64}$/);
 assert.equal(h.persisted.length,1);
 assert.equal(h.persisted[0].outcome,'reconciled-verified');
 await assert.rejects(reconcileAdminSandboxAttempt(baseAttempt,h.services),/already resolved/);
});

test('negative provider readback persists durable evidence but never clears slot regardless of elapsed time',async()=>{
 const h=services({clockTime:'2026-12-07T18:00:00.000Z',identityExpiresAt:'2026-12-07T18:05:00.000Z',observedSetting:false});
 const result=await reconcileAdminSandboxAttempt(baseAttempt,h.services);
 assert.equal(result.state,'reconcile-required');
 assert.equal(result.resolved,false);
 assert.equal(result.reason,'provider-effect-not-observed');
 assert.equal(h.persisted.length,1);
 assert.equal(h.persisted[0].outcome,'held-negative-readback');
});

test('reconcile rejects wrong installation identity, wrong repo identity, runtime revocation, and stale evidence',async()=>{
 const wrongInstall=services({installationId:999});
 await assert.rejects(reconcileAdminSandboxAttempt(baseAttempt,wrongInstall.services),/installation identity mismatch/);
 assert.equal(wrongInstall.reads(),0);
 assert.equal(wrongInstall.persisted.length,0);

 const wrongRepo=services({repoId:1424939667});
 await assert.rejects(reconcileAdminSandboxAttempt(baseAttempt,wrongRepo.services),/readback invalid/);
 assert.equal(wrongRepo.persisted.length,0);

 const paused=services({paused:true});
 await assert.rejects(reconcileAdminSandboxAttempt(baseAttempt,paused.services),/paused or revoked/);
 assert.equal(paused.reads(),0);

 const revoked=services({revoked:true});
 await assert.rejects(reconcileAdminSandboxAttempt(baseAttempt,revoked.services),/paused or revoked/);

 const staleBeforeClaim=services({observedAt:'2026-12-07T11:59:05.000Z'});
 await assert.rejects(reconcileAdminSandboxAttempt(baseAttempt,staleBeforeClaim.services),/stale/);
 assert.equal(staleBeforeClaim.persisted.length,0);

 const staleWindow=services({observedAt:'2026-12-07T11:58:00.000Z'});
 await assert.rejects(reconcileAdminSandboxAttempt(baseAttempt,staleWindow.services),/stale/);
});

test('adapter reconcile enforces schema, freshness, and rejects null SQL outcome',async()=>{
 const calls=[];
 const pg=createPostgresAdminSandboxAdmission({clock:()=>now,db:{query:async(sql,args)=>{
  calls.push({sql,args});
  return {rows:[{outcome:null}]};
 }}});
 await assert.rejects(pg.ledger.reconcile({
  schema:'ultron.admin.reconcile.v1',idempotencyKey:plan.idempotencyKey,planDigest,
  grantId:'grant-reconcile-1',installationId:123,expectedValue:false,observedValue:true,
  targetValue:true,evidenceDigest:'a'.repeat(64),observedAt:'2026-12-07T11:58:00.000Z'
 }),/stale/);
 assert.equal(calls.length,0);
 await assert.rejects(pg.ledger.reconcile({
  schema:'ultron.admin.reconcile.v1',idempotencyKey:plan.idempotencyKey,planDigest,
  grantId:'grant-reconcile-1',installationId:123,expectedValue:false,observedValue:true,
  targetValue:true,evidenceDigest:'a'.repeat(64),observedAt:now
 }),/already resolved/);
 assert.equal(calls.length,1);
 assert.match(calls[0].sql,/brain_reconcile_admin_sandbox/);
});

test('only an attributed acknowledged PATCH can resolve via independent readback',async()=>{
 for(const acknowledged of [true,false]){
  let setting=false;
  const h=services({observedSetting:true,attributed:acknowledged});
  const execResult=await executeAdminSandboxOperation(plan,{
   clock:()=>now,
   control:{read:async()=>({paused:false,revoked:false})},
   identity:{read:async()=>({source:'github-installation-token-readback',verified:true,principal:'admin-app',
    repository,repositoryId:1475989901,installationId:123,actorRef:'github-app:admin-sandbox',
    expiresAt,permissions:{metadata:'read',administration:'write'}})},
   authority:{verify:async(p,d)=>({verified:true,source:'owner-step-up-authorization',
    actor:p.owner,planDigest:d,grantId:'grant-reconcile-1',expiresAt})},
   ledger:{reserve:async()=>({created:true}),assertDispatch:async()=>{},mark:async()=>{}},
   github:{request:async(m)=>{
    if(m==='PATCH'){setting=true;if(!acknowledged)throw Error('lost ack');return {status:200};}
    if(setting)throw Error('readback failed');
    return {id:1475989901,full_name:repository,delete_branch_on_merge:false};
   }}
  });
  assert.equal(execResult.state,'reconcile-required');
  const rec=await reconcileAdminSandboxAttempt(baseAttempt,h.services);
  assert.equal(rec.state,acknowledged?'reconciled-verified':'reconcile-required');
  assert.equal(rec.resolved,acknowledged);
  if(!acknowledged)assert.equal(rec.reason,'provider-effect-unattributed');
 }
});
