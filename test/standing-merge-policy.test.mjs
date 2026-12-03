import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareMergePolicyProposal} from '../cloud/hatchable/lib/standing-merge-policy.js';
const a='a'.repeat(40), b='b'.repeat(64), c='c'.repeat(64);
const now=Date.parse('2026-12-02T00:00:00Z');
const batch=[{prNumber:661,approvedBaseSha:a,inventoryDigest:b},{prNumber:654,approvedBaseSha:a,inventoryDigest:c}];
const policy={schema:'ultron.merge-standing-policy.v1',policyId:'smp-fixture-001',policyVersion:1,ownerCredentialId:'fixture-credential-123',repository:'michaeljwilliams0123/Ultron.MW',repositoryId:1424939667,branchRef:'refs/heads/main',operation:'github.pull_request.squash',delegateAppId:1234567,gateAppId:5765239,notBefore:'2026-12-02T00:00:00Z',expiresAt:'2026-12-09T00:00:00Z',stopVersion:1,maxCostUsd:0,batch};
test('proposal digest is scoped to operation and ordered batch, never grants authority',()=>{
 const p=prepareMergePolicyProposal(policy,{now});
 assert.equal(p.ok,true);
 assert.match(p.digest,/^[a-f0-9]{64}$/);
 assert.equal(p.authorizesMerge,false);
 assert.notEqual(p.digest,prepareMergePolicyProposal({...policy,batch:[batch[1],batch[0]]},{now}).digest);
});


test('release scope, wrong repo or actor and nonzero spend cannot produce a proposal',()=>{
 for(const invalid of [{schema:'ultron.release-standing-policy.v1'},{operation:'cloud.deploy'},{repository:'other/repo'},{repositoryId:1},{branchRef:'refs/heads/dev'},{delegateAppId:5765239},{delegateAppId:0},{gateAppId:1234},{maxCostUsd:1},{authorizesMerge:true}]){
  const r=prepareMergePolicyProposal({...policy,...invalid},{now});
  assert.equal(r.ok,false);
  assert.equal(r.authorizesMerge,false);
 }
});
test('stale or oversized lifetime and malformed policy identity are rejected',()=>{
 for(const invalid of [{expiresAt:'2026-12-01T00:00:00Z'},{expiresAt:'2027-02-01T00:00:00Z'},{notBefore:'2026-12-03T00:00:00Z'},{policyVersion:0},{stopVersion:0},{ownerCredentialId:'short'},{policyId:12},{notBefore:'2026-12-02'}]){
  assert.equal(prepareMergePolicyProposal({...policy,...invalid},{now}).ok,false);
 }
 assert.equal(prepareMergePolicyProposal(policy,{now:Date.parse(policy.expiresAt)}).ok,false);
});
test('scope is immutable under batch tampering and rejects duplicate or incomplete entries',()=>{
 const d=prepareMergePolicyProposal(policy,{now}).digest;
 assert.notEqual(d,prepareMergePolicyProposal({...policy,stopVersion:2},{now}).digest);
 assert.notEqual(d,prepareMergePolicyProposal({...policy,delegateAppId:7654321},{now}).digest);
 assert.notEqual(d,prepareMergePolicyProposal({...policy,batch:[{...batch[0],inventoryDigest:c},batch[1]]},{now}).digest);
 for(const invalid of [[],[batch[0],batch[0]],[batch[0],,],[{...batch[0],approvedBaseSha:'0'.repeat(40)}],[{...batch[0],inventoryDigest:'invalid'}],[{...batch[0],override:true}]]){
  assert.equal(prepareMergePolicyProposal({...policy,batch:invalid},{now}).ok,false);
 }
});


test('policy identifiers must be strings rather than coercible objects',()=>{
 const r=prepareMergePolicyProposal({...policy,policyId:{toString(){return policy.policyId;}}},{now});
 assert.equal(r.ok,false);
});


test('policy proposals reject accessor and hidden fields before reading them',()=>{
 let reads=0;
 const accessor={...policy};
 Object.defineProperty(accessor,'policyId',{enumerable:true,get(){reads++;return policy.policyId;}});
 assert.equal(prepareMergePolicyProposal(accessor,{now}).ok,false);
 assert.equal(reads,0);
 const hidden={...policy,override:true};
 Object.defineProperty(hidden,'policyId',{enumerable:false});
 assert.equal(prepareMergePolicyProposal(hidden,{now}).ok,false);
});


test('proposal rejects custom iteration, accessors and array metadata without invoking them',()=>{
 let reads=0;
 const custom=[batch[0]];
 Object.defineProperty(custom,Symbol.iterator,{value:function*(){reads++;yield batch[0];}});
 const accessor=[batch[0]];
 Object.defineProperty(accessor,'0',{enumerable:true,get(){reads++;return batch[0];}});
 const extra=[batch[0]];extra.metadata=true;
 for(const items of [custom,accessor,extra])assert.equal(prepareMergePolicyProposal({...policy,batch:items},{now}).ok,false);
 assert.equal(reads,0);
});
