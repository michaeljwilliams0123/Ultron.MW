import test from 'node:test';
import assert from 'node:assert/strict';
import * as executor from '../src/admin-executor.mjs';
import * as transport from '../src/admin-github-transport.mjs';

const repo='michaeljwilliams0123/Ultron.MW-Admin-Sandbox';
const root='/repos/'+repo;
const primary='michaeljwilliams0123/Ultron.MW';
const now='2026-12-05T12:00:00Z', expiry='2026-12-05T12:05:00Z';
const plan=(value=true,id='forward')=>({schema:'ultron.admin.plan.v1',
 owner:'michaeljwilliams0123',repository:repo,operation:'repository.settings.update',
 params:{setting:'delete_branch_on_merge',value},expected:{value:!value},
 idempotencyKey:'admin:sandbox-'+id,expiresAt:expiry,maxCostCents:0});
function harness({repoId=1475989901,identityRepo=repo,loseAck=false,standing=false,changeWhileReserving=false}={}){
 let setting=false, writes=0, tokens=0;
 const calls=[], records=new Map(), grants=[];
 const github=transport.createAdminSandboxGitHubTransport({
  getToken:async()=>{tokens++;return {token:'offline-test-token'}},
  fetchImpl:async(url,init)=>{
   assert.equal(url,'https://api.github.com'+root);
   calls.push(init.method);
   if(init.method==='PATCH'){
    writes++;setting=JSON.parse(init.body).delete_branch_on_merge;
    if(loseAck)throw Error('response lost');
   }
   return {ok:true,status:200,json:async()=>({id:repoId,full_name:repo,delete_branch_on_merge:setting})};
  }
 });
 const services={clock:()=>now,control:{read:async()=>({paused:false,revoked:false})},
 identity:{read:async()=>({source:'github-installation-token-readback',verified:true,principal:'admin-app',
 repository:identityRepo,repositoryId:1475989901,installationId:123,actorRef:'github-app:admin-sandbox',
 expiresAt:expiry,permissions:{metadata:'read',administration:'write'}})},
 authority:{verify:async(p,digest)=>{
  grants.push(p.idempotencyKey);
  return {source:standing?'owner-standing-authorization':'owner-step-up-authorization',
   verified:true,actor:'michaeljwilliams0123',planDigest:digest,grantId:'grant-'+p.idempotencyKey,expiresAt:expiry};
 }},
 ledger:{reserve:async(record)=>{
  if(records.has(record.idempotencyKey))return {created:false};
  records.set(record.idempotencyKey,structuredClone(record));
  if(changeWhileReserving)setting=true; // An independent sandbox actor changed it.
  return {created:true};
 },assertDispatch:async()=>{},mark:async(record)=>{records.set(record.idempotencyKey,structuredClone(record));}},github};
 return {services,records,grants,calls,observe:()=>({setting,writes,tokens})};
}
test('sandbox-only forward and separately authorized restoration',async()=>{
 const h=harness();
 for(const p of [plan(),plan(false,'restore')]){
  const result=await executor.executeAdminSandboxOperation(p,h.services);
  assert.equal(result.state,'verified');
  const receipt=h.records.get(p.idempotencyKey);
  assert.equal(receipt.repository,repo);
  assert.equal(receipt.planDigest,result.planDigest);
  assert.equal(h.observe().setting,p.params.value);
 }
 assert.equal(h.observe().writes,2);
 assert.equal(h.records.size,2);
 assert.equal(new Set(h.grants).size,2);
 assert.equal(h.observe().setting,false);
});
test('default executor still rejects sandbox and sandbox rejects primary plans',async()=>{
 const h=harness();
 await assert.rejects(executor.executeAdminOperation(plan(),h.services),/scope/);
 await assert.rejects(executor.executeAdminSandboxOperation({...plan(),repository:primary},h.services),/scope/);
 assert.equal(h.observe().writes,0);
 assert.equal(h.observe().tokens,0);
});
test('sandbox executor denies other settings and operations before credential access',async()=>{
 const h=harness();
 for(const p of [{...plan(),params:{setting:'allow_squash_merge',value:true}},
  {...plan(),operation:'actions.dispatch',params:{workflow:'verify.yml',ref:'main'},expected:{}}]){
  await assert.rejects(executor.executeAdminSandboxOperation(p,h.services),/scope/);
 }
 assert.equal(h.observe().tokens,0);
});
test('sandbox denies mismatched installation repository or standing grant',async()=>{
 for(const options of [{identityRepo:primary},{standing:true}]){
  const h=harness(options);
  await assert.rejects(executor.executeAdminSandboxOperation(plan(),h.services),/identity|authorization/);
  assert.equal(h.observe().tokens,0);
 }
});
test('sandbox rejects wrong provider repository id before reservation or write',async()=>{
 const h=harness({repoId:1424939667});
 await assert.rejects(executor.executeAdminSandboxOperation(plan(),h.services),/repository|precondition/);
 assert.equal(h.observe().writes,0);
 assert.equal(h.records.size,0);
});
test('sandbox transport rejects all off-target routes and payloads before token acquisition',async()=>{
 const h=harness(),t=h.services.github;
 for(const [m,p,d] of [['GET','/repos/'+primary],['PATCH','/repos/'+primary,{delete_branch_on_merge:true}],
 ['POST',root+'/actions/workflows/verify.yml/dispatches',{}],['PATCH',root,{visibility:'public'}],
 ['PATCH',root,{delete_branch_on_merge:true,allow_squash_merge:false}],['PATCH',root,{delete_branch_on_merge:1}],
 ['PATCH',root],['GET',root,{}],['GET',root+'?x=1']]){
  await assert.rejects(t.request(m,p,d),/denied|invalid/);
 }
 assert.equal(h.observe().tokens,0);
});
test('sandbox lost provider acknowledgement cannot be replayed',async()=>{
 const h=harness({loseAck:true});
 const p=plan();
 assert.equal((await executor.executeAdminSandboxOperation(p,h.services)).state,'reconcile-required');
 await assert.rejects(executor.executeAdminSandboxOperation(p,h.services),/precondition/);
 assert.equal(h.observe().writes,1);
});

test('sandbox write holds when provider setting changes after durable reservation',async()=>{
 const h=harness({changeWhileReserving:true});
 const p=plan();
 const result=await executor.executeAdminSandboxOperation(p,h.services);
 assert.equal(result.state,'aborted-before-dispatch');
 assert.equal(h.records.get(p.idempotencyKey).state,'aborted-before-dispatch');
 assert.equal(h.observe().setting,true);
 assert.equal(h.observe().writes,0);
});

test('sandbox requires a durable dispatch fence',async()=>{
 const h=harness();
 delete h.services.ledger.assertDispatch;
 await assert.rejects(executor.executeAdminSandboxOperation(plan(),h.services),/dispatch fence/);
 assert.equal(h.observe().writes,0);
 assert.equal(h.records.size,0);
});
test('sandbox policy or credential loss at the durable fence prevents the write',async()=>{
 const h=harness();
 h.services.ledger.assertDispatch=async()=>{throw Error('claim outcome unavailable')};
 const result=await executor.executeAdminSandboxOperation(plan(),h.services);
 assert.equal(result.state,'reconcile-required');
 assert.equal(result.reason,'sandbox-dispatch-claim-unavailable');
 assert.equal(h.observe().writes,0);
 assert.equal(h.records.get(plan().idempotencyKey).state,'reserved');
});

test('sandbox cannot report a pre-dispatch abort when its durable receipt is uncertain',async()=>{
 const h=harness({changeWhileReserving:true});
 h.services.ledger.mark=async()=>{throw Error('database unavailable')};
 const result=await executor.executeAdminSandboxOperation(plan(),h.services);
 assert.equal(result.state,'reconcile-required');
 assert.equal(result.ledgerMarkFailed,true);
 assert.equal(h.records.get(plan().idempotencyKey).state,'reserved');
 assert.equal(h.observe().writes,0);
});
