import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync} from 'node:crypto';
import {executeAdminSandboxWithInstallation} from '../src/admin-sandbox-runtime.mjs';
import {validateAdminSandboxPlan} from '../src/admin-executor.mjs';
const repo='michaeljwilliams0123/Ultron.MW-Admin-Sandbox',id=1475989901;
const {privateKey}=generateKeyPairSync('rsa',{modulusLength:2048});
const configuration={appId:'123',installationId:'456',privateKey:privateKey.export({type:'pkcs1',format:'pem'})};
function fixture({scopeMismatch=false,installationMismatch=false,deny=false,revokeFailure=false,lostAck=false,httpFailure=false}={}){
 const plan={schema:'ultron.admin.plan.v1',owner:'michaeljwilliams0123',repository:repo,operation:'repository.settings.update',params:{setting:'delete_branch_on_merge',value:true},expected:{value:false},idempotencyKey:'admin:sandbox-runtime',expiresAt:new Date(Date.now()+120000).toISOString(),maxCostCents:0};
 const digest=validateAdminSandboxPlan(plan,new Date().toISOString()).planDigest;
 const calls=[],records=[];let setting=false,claimed=false;
 const db={query:async(sql,args)=>{
  if(sql.includes('AS "expiresAt"'))return {rows:deny?[]:[{grantId:'grant-runtime',expiresAt:plan.expiresAt}]};
  if(sql.startsWith('SELECT paused'))return {rows:[{paused:false}]};
  if(sql.includes('brain_reserve_admin_sandbox'))return {rows:[{key:args[0]}]};
  if(sql.includes('SET dispatch_claimed_at')){claimed=true;return {rows:[{key:args[0]}]};}
  if(sql.includes('SET state=$6')){records.push({state:args[5],status:args[6]});return {rows:[{key:args[0]}]};}
  throw Error('unexpected query');
 }};
 const token='fixture-sandbox-token',installation={id:456,app_id:123,account:{login:'michaeljwilliams0123'},suspended_at:null,permissions:{administration:'write',metadata:'read'}};
 const fetchImpl=async(url,init)=>{
  const path=url.slice('https://api.github.com'.length);calls.push({path,method:init.method,body:init.body,auth:init.headers.Authorization});
  const reply=(status,value)=>({status,ok:status>=200&&status<300,json:async()=>value});
  if(path==='/app')return reply(200,{id:123,slug:'fixture-admin',owner:{login:'michaeljwilliams0123'}});
  if(path==='/app/installations/456')return reply(200,installation);
  if(path==='/repos/'+repo+'/installation')return reply(200,{...installation,id:installationMismatch?999:456});
  if(path==='/app/installations/456/access_tokens')return reply(201,{token,expires_at:new Date(Date.now()+300000).toISOString(),repositories:[{id,full_name:repo,owner:{login:'michaeljwilliams0123'}}],permissions:{administration:'write',metadata:'read',...(scopeMismatch?{contents:'write'}:{})}});
  assert.equal(init.headers.Authorization,'Bearer '+token);
  if(path==='/installation/token')return reply(revokeFailure?500:204,null);
  assert.equal(path,'/repos/'+repo);
  if(init.method==='PATCH'){
   assert.equal(claimed,true);
   assert.deepEqual(JSON.parse(init.body),{delete_branch_on_merge:true});
   if(httpFailure)return reply(503,null);
   setting=true;if(lostAck)throw Error('lost ack');return reply(200,{});
  }
  return reply(200,{id,full_name:repo,delete_branch_on_merge:setting});
 };
 return {args:{configuration,db,plan,fetchImpl},calls,records,digest};
}
test('verified installation token is bound to exact sandbox mutation and revoked',async()=>{
 const h=fixture();const result=await executeAdminSandboxWithInstallation(h.args);
 assert.equal(result.state,'verified');assert.equal(result.planDigest,h.digest);assert.equal(result.tokenRevoked,true);
 assert.equal(h.calls.filter(c=>c.method==='PATCH').length,1);
 assert.deepEqual(h.records,[{state:'verified',status:200}]);
 assert.equal(h.calls.at(-1).path,'/installation/token');
 assert.doesNotMatch(JSON.stringify(result),/fixture-sandbox-token/);
});
test('missing owner approval denies before provider; mismatched installation denies before mint',async()=>{
 const a=fixture({deny:true});assert.equal((await executeAdminSandboxWithInstallation(a.args)).state,'held');assert.equal(a.calls.length,0);
 const b=fixture({installationMismatch:true});assert.equal((await executeAdminSandboxWithInstallation(b.args)).state,'held');assert.equal(b.calls.some(c=>c.method==='POST'),false);
});
test('overbroad token is revoked and never dispatched',async()=>{
 const h=fixture({scopeMismatch:true});const result=await executeAdminSandboxWithInstallation(h.args);
 assert.equal(result.state,'held');assert.equal(result.tokenRevoked,true);assert.equal(h.calls.some(c=>c.method==='PATCH'),false);
});
test('lost acknowledgment is never replayed; cleanup failure is explicit',async()=>{
 const a=fixture({lostAck:true});const outcome=await executeAdminSandboxWithInstallation(a.args);
 assert.equal(outcome.state,'reconcile-required');assert.equal(a.calls.filter(c=>c.method==='PATCH').length,1);assert.deepEqual(a.records,[{state:'reconcile-required',status:null}]);assert.equal(outcome.tokenRevoked,true);
 const b=fixture({revokeFailure:true});const result=await executeAdminSandboxWithInstallation(b.args);assert.equal(result.state,'verified');assert.equal(result.tokenRevoked,false);assert.equal(result.productionAccepted,false);
});
test('HTTP 503 is preserved as uncertain and never retried',async()=>{
 const h=fixture({httpFailure:true});const result=await executeAdminSandboxWithInstallation(h.args);
 assert.equal(result.state,'reconcile-required');assert.equal(h.calls.filter(c=>c.method==='PATCH').length,1);assert.deepEqual(h.records,[{state:'reconcile-required',status:503}]);
});
