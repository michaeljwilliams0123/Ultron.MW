import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign} from 'node:crypto';
import {verifyAdminSandboxExecutorIdentity} from '../cloud/hatchable/lib/admin-sandbox-executor-identity.js';
const repo='michaeljwilliams0123/Ultron.MW',env='production-admin-sandbox',workflow=repo+'/.github/workflows/admin-sandbox-execute.yml@refs/heads/main';
const now=Date.now(),epoch=Math.floor(now/1000),sha='a'.repeat(40);
const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048});
const jwk={...publicKey.export({format:'jwk'}),kid:'fixture-key',alg:'RS256'};
const claims={iss:'https://token.actions.githubusercontent.com',aud:'ultron.admin-sandbox-executor.v1',repository:repo,repository_id:'1424939667',repository_owner:'michaeljwilliams0123',repository_owner_id:'308995719',ref:'refs/heads/main',ref_type:'branch',environment:env,workflow_ref:workflow,workflow_sha:sha,sha,event_name:'workflow_dispatch',runner_environment:'github-hosted',actor:'michaeljwilliams0123',actor_id:'308995719',run_id:'12345',run_attempt:'1',jti:'synthetic-jti-123',iat:epoch-1,nbf:epoch-1,exp:epoch+120,sub:'repo:'+repo+':environment:'+env};
const encode=o=>Buffer.from(JSON.stringify(o)).toString('base64url');
const token=(patch={})=>{const data=encode({alg:'RS256',kid:jwk.kid})+'.'+encode({...claims,...patch});return data+'.'+sign('RSA-SHA256',Buffer.from(data),privateKey).toString('base64url')};
const fetchJwks=async url=>{assert.equal(url,'https://token.actions.githubusercontent.com/.well-known/jwks');return {ok:true,json:async()=>({keys:[jwk]})}};
const verify=(patch={},options={})=>verifyAdminSandboxExecutorIdentity({token:token(patch),fetchJwks,now,readMain:async()=>sha,...options});
test('signed exact-main manual executor identity is explicitly non-authorizing',async()=>{
 const v=await verify();assert.equal(v.sha,sha);assert.equal(v.workflowRunId,12345);assert.equal(v.authorizesExecution,false);assert.equal(v.providerWrites,0);
});
test('wrong audience, source, owner, environment, workflow, runner or event is denied',async()=>{
 for(const patch of [{aud:'ultron.release-authorizer.v1'},{repository_id:'1'},{actor:'other'},{actor_id:'1'},{environment:'production-autonomous-release'},{workflow_ref:workflow.replace('admin-sandbox-execute','release-authorize')},{workflow_sha:'b'.repeat(40)},{sha:'b'.repeat(40)},{runner_environment:'self-hosted'},{event_name:'schedule'},{event_name:'workflow_run'},{event_name:'pull_request_target'},{ref_type:'tag'},{run_attempt:'2'},{run_attempt:undefined},{nbf:epoch+120},{exp:epoch},{sub:'repo:other/repo:environment:'+env},{job_workflow_ref:'other/repo/.github/workflows/x.yml@refs/heads/main'}])await assert.rejects(verify(patch),undefined,JSON.stringify(patch));
});
test('independent main observation is mandatory and a forged signature never reaches it',async()=>{
 await assert.rejects(verify({}, {readMain:async()=> 'b'.repeat(40)}));
 await assert.rejects(verify({}, {readMain:async()=>{throw Error('unavailable')}}));
 let reads=0;const parts=token().split('.');parts[2]=(parts[2][0]==='A'?'B':'A')+parts[2].slice(1);
 await assert.rejects(verify({}, {token:parts.join('.'),readMain:async()=>{reads++;return sha}}));assert.equal(reads,0);
});
test('executor identity exposes only a hashed token identifier and exact canonical run',async()=>{
 const v=await verify();
 assert.equal(v.jti,undefined);
 assert.match(v.tokenIdDigest,/^[a-f0-9]{64}$/);
 assert.equal(v.tokenIdDigest,(await import('node:crypto')).createHash('sha256').update(claims.jti).digest('hex'));
 for(const run_id of ['01','1e3',' 12345','12345.0',true]) await assert.rejects(verify({run_id}));
});
test('executor identity expires during independent main verification',async()=>{
 let current=now;
 await assert.rejects(verify({}, {clock:()=>current,readMain:async()=>{current=(epoch+120)*1000;return sha}}),/untrusted/);
});
test('private coordinator requires signed OIDC and derives exact plan binding from trusted installation configuration',async()=>{
 const {createAdminSandboxIntentCoordinator}=await import('../cloud/hatchable/lib/admin-sandbox-intent-tickets.js');
 const {createHash}=await import('node:crypto');
 const plan={schema:'ultron.admin.plan.v1',owner:'michaeljwilliams0123',repository:'michaeljwilliams0123/Ultron.MW-Admin-Sandbox',
  operation:'repository.settings.update',params:{setting:'delete_branch_on_merge',value:true},expected:{value:false},
  idempotencyKey:'admin:sandbox-coordinator-fixture',expiresAt:new Date(Date.now()+90000).toISOString(),maxCostCents:0};
 const grantId='fixture-owner-grant';
 const args=[];
 const coordinator=createAdminSandboxIntentCoordinator({installationId:123,fetchJwks,readMain:async()=>sha,
  db:{query:async(sql,p)=>{args.push(p);return {rows:[{key:sql.includes('brain_issue_')?p[0]:p[1]}]}}}});
 const body={mode:'issue',plan,grantId};
 await assert.rejects(coordinator.handle({body,token:token({actor:'other'})}),/unavailable/);
 await assert.rejects(coordinator.handle({body:{...body,installationId:999},token:token()}),/unavailable/);
 await assert.rejects(coordinator.handle({body:{...body,plan:{...plan,repository:repo}},token:token()}),/unavailable/);
 assert.equal(args.length,0);
 const issued=await coordinator.handle({body,token:token()});
 assert.match(issued.ticket,/^[a-f0-9]{64}$/);
 assert.equal(issued.authorizesExecution,false);
 assert.deepEqual(args[0].slice(1,6),[plan.idempotencyKey,createHash('sha256').update(JSON.stringify(plan)).digest('hex'),grantId,123,false]);
 assert.equal(args[0][0],createHash('sha256').update(issued.ticket).digest('hex'));
 const claimed=await coordinator.handle({body:{...body,mode:'claim',ticket:issued.ticket},token:token()});
 assert.equal(claimed.status,'dispatch-claimed');assert.equal(claimed.providerWrites,0);
 assert.equal(JSON.stringify(claimed).includes(issued.ticket),false);
});
