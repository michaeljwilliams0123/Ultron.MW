import test from 'node:test';
import assert from 'node:assert/strict';
import { describeMergeHold } from '../src/council-hold-diagnostics.mjs';
const head='a'.repeat(40), base='b'.repeat(40);
const observed={sourceSha:head,baseSha:base,prNumber:668};
function fixture(reason='tier-quorum-not-met',riskTier=2){
 return {...observed,schema:'ultron.council-adaptive-shadow.v1',policyVersion:3,mode:'shadow',authorizesMerge:false,decision:'held',reason,riskTier,approvedCount:5,requiredCount:[4,5,6,7,7][riskTier],nonApprovals:['Builder','Sentinel'],unavailableModels:reason==='multiple-model-outages'?['Builder','Sentinel']:[],paidSpendAuthorizedUsd:0};
}
test('routine opinion quorum and explicit outages are friction diagnostics only',()=>{
 for(const reason of ['tier-quorum-not-met','multiple-model-outages']){
  const r=describeMergeHold(observed,fixture(reason));
  assert.equal(r.category,'review-friction');
  assert.equal(r.authorizesMerge,false);
  assert.equal(r.productionAccepted,false);
 }
});
test('material and unresolved findings are never classified as mere reviewer friction',()=>{
 for(const reason of ['material-or-unclassified-source-finding','material-or-unclassified-role-dissent','material-or-unclassified-model-dissent','source-screening-incomplete','source-screening-coverage-incomplete','exact-head-ci-incomplete','role-attestations-unverified','unexplained-governor-hold']){
  const r=describeMergeHold(observed,fixture(reason));
  assert.equal(r.category,'evidence-required');
  assert.equal(r.authorizesMerge,false);
 }
});
test('high and critical work retains enhanced review even for quorum or outage',()=>{
 for(const tier of [3,4]){
  const r=describeMergeHold(observed,fixture('tier-quorum-not-met',tier));
  assert.equal(r.category,'enhanced-review');
  assert.equal(r.authorizesMerge,false);
 }
});
test('missing, stale, unknown or forged shadow data fails closed',()=>{
 for(const bad of [null,{...fixture(),sourceSha:'c'.repeat(40)},{...fixture(),baseSha:'c'.repeat(40)},{...fixture(),prNumber:669},{...fixture(),policyVersion:4},{...fixture(),authorizesMerge:true},{...fixture(),reason:'unknown'},{...fixture(),riskTier:-1},{...fixture(),paidSpendAuthorizedUsd:1},{...fixture(),approvedCount:8},{...fixture(),requiredCount:1},{...fixture('multiple-model-outages'),unavailableModels:[]}]){
  const r=describeMergeHold(observed,bad);
  assert.equal(r.category,'unverified');
  assert.equal(r.authorizesMerge,false);
 }
});
test('eligible shadow is not permission or evidence of actual merge',()=>{
 const r=describeMergeHold(observed,{...fixture(),decision:'eligible',reason:'shadow-quorum-satisfied',approvedCount:6});
 assert.equal(r.category,'shadow-eligible');
 assert.equal(r.authorizesMerge,false);
 assert.equal(r.productionAccepted,false);
});

test('contradictory eligible or quorum results are not validated',()=>{
 for(const bad of [{...fixture(),decision:'eligible',reason:'shadow-quorum-satisfied'},
   {...fixture(),approvedCount:6},{...fixture('multiple-model-outages'),unavailableModels:['Builder','Builder']}]){
  assert.equal(describeMergeHold(observed,bad).category,'unverified');
 }
});

test('sparse unavailable-model records do not establish review friction',()=>{
 const r=describeMergeHold(observed,{...fixture('multiple-model-outages'),unavailableModels:['Builder',,]});
 assert.equal(r.category,'unverified');
 assert.equal(r.authorizesMerge,false);
});


test('outages require two or three distinct recognized model roles',()=>{
 const valid=describeMergeHold(observed,{...fixture('multiple-model-outages'),unavailableModels:['Sentinel','Builder','Skeptic']});
 assert.equal(valid.category,'review-friction');
 for(const roles of [['Builder','Skeptic','Builder'],['Builder','Skeptic','Other'],['Builder','Skeptic','Sentinel','Other'],['Builder',undefined]]){
  assert.equal(describeMergeHold(observed,{...fixture('multiple-model-outages'),unavailableModels:roles}).category,'unverified');
 }
});
