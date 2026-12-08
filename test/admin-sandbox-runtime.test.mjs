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
test('authenticated runtime refuses missing OIDC before provider activity',async()=>{
 const {executeAuthenticatedAdminSandboxWithInstallation}=await import('../src/admin-sandbox-runtime.mjs');
 const h=fixture();
 const result=await executeAuthenticatedAdminSandboxWithInstallation(h.args);
 assert.equal(result.state,'held');
 assert.equal(h.calls.length,0);
});
test('authenticated runtime binds verified workflow to the exact dispatch before PATCH',async()=>{
 const {executeAuthenticatedAdminSandboxWithInstallation}=await import('../src/admin-sandbox-runtime.mjs');
 const {sign}=await import('node:crypto');
 const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048});
 const sha='a'.repeat(40),repo='michaeljwilliams0123/Ultron.MW',environment='production-admin-sandbox';
 const epoch=Math.floor(Date.now()/1000),workflow=repo+'/.github/workflows/admin-sandbox-execute.yml@refs/heads/main';
 const claims={iss:'https://token.actions.githubusercontent.com',aud:'ultron.admin-sandbox-executor.v1',repository:repo,repository_id:'1424939667',repository_owner:'michaeljwilliams0123',repository_owner_id:'308995719',ref:'refs/heads/main',ref_type:'branch',environment,workflow_ref:workflow,workflow_sha:sha,sha,event_name:'workflow_dispatch',runner_environment:'github-hosted',actor:'michaeljwilliams0123',actor_id:'308995719',run_id:'12345',run_attempt:'1',jti:'runtime-fixture-jti',iat:epoch-1,nbf:epoch-1,exp:epoch+120,sub:'repo:'+repo+':environment:'+environment};
 const enc=o=>Buffer.from(JSON.stringify(o)).toString('base64url');
 const data=enc({alg:'RS256',kid:'fixture'})+'.'+enc(claims);
 const oidcToken=data+'.'+sign('RSA-SHA256',Buffer.from(data),privateKey).toString('base64url');
 const fetchJwks=async()=>({ok:true,json:async()=>({keys:[{...publicKey.export({format:'jwk'}),kid:'fixture',alg:'RS256'}]})});
 const h=fixture();
 let claimsCount=0,reads=0;
 const original=h.args.db.query;
 h.args.db.query=async(sql,args)=>{
  if(sql.includes('brain_claim_bound_admin_sandbox_dispatch')){
   claimsCount++;
   assert.deepEqual(args.slice(0,5),[h.args.plan.idempotencyKey,h.digest,'grant-runtime',456,false]);
   assert.equal(args[5],sha);assert.equal(args[6],12345);assert.equal(args[7],1);
   assert.match(args[8],/^[a-f0-9]{64}$/);assert.equal(args[9],claims.exp);
   return original('SET dispatch_claimed_at',args);
  }
  if(sql.includes('SET dispatch_claimed_at'))assert.fail('unbound dispatch forbidden in authenticated composition');
  return original(sql,args);
 };
 const result=await executeAuthenticatedAdminSandboxWithInstallation({...h.args,oidcToken,fetchJwks,readMain:async()=>{reads++;return sha}});
 assert.equal(result.state,'verified');assert.equal(result.productionAccepted,false);
 assert.equal(claimsCount,1);assert.equal(reads,2);
 assert.equal(h.calls.filter(c=>c.method==='PATCH').length,1);
 assert.doesNotMatch(JSON.stringify(result),/runtime-fixture-jti|fixture-sandbox-token/);
 const drift=fixture();let driftReads=0;
 const held=await executeAuthenticatedAdminSandboxWithInstallation({...drift.args,oidcToken,fetchJwks,readMain:async()=>++driftReads===1?sha:'b'.repeat(40)});
 assert.equal(held.state,'reconcile-required');assert.equal(drift.calls.some(c=>c.method==='PATCH'),false);
});
