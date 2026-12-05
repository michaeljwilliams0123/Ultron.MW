import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import * as verifier from '../scripts/verify-admin-operator.mjs';

const {privateKey}=crypto.generateKeyPairSync('rsa',{modulusLength:2048});
const config={appId:'123',installationId:'456',privateKey:privateKey.export({type:'pkcs1',format:'pem'})};
const repo='michaeljwilliams0123/Ultron.MW-Admin-Sandbox';
const credential='simulated-probe-token';
function fixture(overrides={},readback={},revokeStatus=204){
 const calls=[];
 const fetchImpl=async(url,init)=>{
  calls.push({url,method:init.method??'GET',body:init.body,authorization:init.headers.Authorization});
  if(url.endsWith('/access_tokens'))return {ok:true,json:async()=>({
   token:credential,expires_at:new Date(Date.now()+300000).toISOString(),
   permissions:{administration:'write',metadata:'read'},
   repositories:[{id:1475989901}],...overrides
  })};
  if(url==='https://api.github.com/installation/token')return {ok:revokeStatus===204,status:revokeStatus};
  assert.equal(url,'https://api.github.com/repos/'+repo);
  return {ok:true,json:async()=>({id:1475989901,full_name:repo,delete_branch_on_merge:false,...readback})};
 };
 return {calls,fetchImpl};
}
test('explicit write-permission probe checks scoped grant and revokes temporary token without repository mutation',async()=>{
 const h=fixture();
 const evidence=await verifier.verifyAdminSandboxWritePermission(config,{fetchImpl:h.fetchImpl});
 assert.equal(evidence.repository,repo);
 assert.equal(evidence.repositoryId,1475989901);
 assert.equal(evidence.permissions.administration,'write');
 assert.equal(evidence.tokenRevoked,true);
 assert.equal(evidence.repositoryMutationPerformed,false);
 assert.equal(evidence.productionAccepted,false);
 assert.equal(evidence.observedSetting,false);
 assert.deepEqual(JSON.parse(h.calls[0].body),{repository_ids:[1475989901],permissions:{administration:'write'}});
 assert.deepEqual(h.calls.map(c=>c.method),['POST','GET','DELETE']);
 assert.equal(h.calls[2].authorization,'Bearer '+credential);
 assert.doesNotMatch(JSON.stringify(evidence),/simulated-probe-token/);
});
test('reject broader repository access, read-only access and extra grants; revoke token even on rejection',async()=>{
 for(const overrides of [{repositories:[{id:1475989901},{id:1424939667}]},
 {permissions:{administration:'read',metadata:'read'}},
 {permissions:{administration:'write',metadata:'read',contents:'write'}}]){
  const h=fixture(overrides);
  await assert.rejects(verifier.verifyAdminSandboxWritePermission(config,{fetchImpl:h.fetchImpl}),/scope|permission|repository/i);
  assert.deepEqual(h.calls.map(c=>c.method),['POST','DELETE']);
 }
});
test('wrong provider readback and missing setting are rejected and revoke token',async()=>{
 for(const readback of [{id:1424939667},{full_name:'other/repo'},{delete_branch_on_merge:null}]){
  const h=fixture({},readback);
  await assert.rejects(verifier.verifyAdminSandboxWritePermission(config,{fetchImpl:h.fetchImpl}),/readback|setting|repository/i);
  assert.deepEqual(h.calls.map(c=>c.method),['POST','GET','DELETE']);
 }
});
test('failed token revocation prevents successful evidence',async()=>{
 const h=fixture({}, {},500);
 await assert.rejects(verifier.verifyAdminSandboxWritePermission(config,{fetchImpl:h.fetchImpl}),/revoc|revok/i);
});
