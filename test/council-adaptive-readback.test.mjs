import test from 'node:test';
import assert from 'node:assert/strict';
import {buildGateCheckRun, applyAdaptivePolicy} from '../src/council-trusted-gate.mjs';
import {readAdaptiveCouncilShadow, readAdaptiveCouncilDecision, readAdaptiveCouncilOutageMerge, readTrustedMergedCouncilDecision, buildReleaseProof} from '../src/evidence/release-proof.mjs';

const HEAD='a'.repeat(40), BASE='b'.repeat(40), MAIN='c'.repeat(40), PR=613;
const roles=['Builder','Skeptic','Steward','Predictor','Generator','Sentinel','Companion'];
const models=['Builder','Skeptic','Sentinel'];
const tiers=['administrative','low','standard','high','critical'], thresholds=[4,5,6,7,7];
const policy={schema:'ultron.council-adaptive-policy.v3',policyVersion:3,mode:'active',maxPaidSpendUsd:0};
const target={sourceSha:HEAD,baseSha:BASE,prNumber:PR};
const repository={id:1424939667,full_name:'michaeljwilliams0123/Ultron.MW'};
const sourcePr={number:PR,state:'closed',draft:false,merged_at:'2026-11-29T16:00:00Z',merge_commit_sha:MAIN,
 head:{sha:HEAD,repo:repository},base:{ref:'main',repo:repository}};
const ci={verified:true,status:'verified',headSha:MAIN,workflowId:388875616,runId:1};
const deployment={target:'hatchable-v177',sourceSha:MAIN,artifactDigest:'sha256:'+'d'.repeat(64),
 receiptId:'fixture',independentReadback:true};

function fixture(tier=2,votes=7,unavailable=[]){
 const legacy={schema:'ultron.council-trusted-gate.v2',status:'held',reason:'council-not-unanimous',
  sourceSha:HEAD,baseSha:BASE,prNumber:PR,approvedCount:votes,holdRoles:roles.slice(votes),
  modelHoldRoles:unavailable,securitySensitive:false,securityPaths:[],overrideUsed:false};
 const shadow={schema:'ultron.council-adaptive-shadow.v1',policyVersion:3,mode:'shadow',authorizesMerge:false,
  sourceSha:HEAD,baseSha:BASE,prNumber:PR,riskTier:tier,riskName:tiers[tier],requiredCount:thresholds[tier],
  approvedCount:votes,nonApprovals:roles.slice(votes),unavailableModels:unavailable,
  paidSpendAuthorizedUsd:0,decision:'eligible',reason:'shadow-quorum-satisfied'};
 return {legacy,shadow};
}
function published(tier=2,votes=7,unavailable=[],p=policy){
 const {legacy,shadow}=fixture(tier,votes,unavailable);
 return {id:1,app:{id:5765239,slug:'ultron-council-gate'},
  ...buildGateCheckRun(applyAdaptivePolicy(legacy,shadow,p),{sha:HEAD,prNumber:PR})};
}

test('total-outage publisher readback is diagnostic merge evidence only',async()=>{
 const check=published(2,7,models);
 assert.equal(check.conclusion,'success');
 const shadow=await readAdaptiveCouncilShadow(check,target);
 assert.deepEqual(shadow?.unavailableModels,models);
 const diagnostic=await readAdaptiveCouncilOutageMerge(check,target);
 assert.equal(diagnostic?.autonomousReleaseEligible,false);
 assert.deepEqual(diagnostic?.modelReviewUnavailable,models);
 assert.equal(await readAdaptiveCouncilDecision(check,target),null);
 const args={commitSha:MAIN,sourcePr,councilCheck:check,integrationBaseSha:BASE,ci,deployment};
 assert.equal(await readTrustedMergedCouncilDecision(args),null);
 const proof=await buildReleaseProof(args);
 assert.equal(proof.verified,false);
 assert.equal(proof.council.verified,false);
 assert.equal(proof.deployment.verified,true);
 assert.equal(proof.council.adaptiveOutageMerge?.autonomousReleaseEligible,false);
 assert.deepEqual(proof.council.adaptiveOutageMerge?.modelReviewUnavailable,models);
});

test('activated routine tiers accept 4/5/6/7 without inventing approval',async()=>{
 for(const [tier,votes] of [[0,4],[1,5],[2,6],[2,7]]){
  const check=published(tier,votes);
  assert.equal(check.conclusion,'success');
  const decision=await readAdaptiveCouncilDecision(check,target);
  assert.equal(decision?.mode,votes+'/7');
  assert.equal(decision?.requiredCount,thresholds[tier]);
  assert.equal(await readAdaptiveCouncilOutageMerge(check,target),null);
 }
 const one=published(2,6,['Sentinel']);
 assert.equal(one.conclusion,'success');
 assert.equal((await readAdaptiveCouncilDecision(one,target))?.mode,'6/7');
});

test('partial quorum, partial multi-outage, high risk and shadow policy cannot pass',async()=>{
 for(const check of [published(2,5),published(2,6,models),published(2,7,['Builder','Skeptic']),
  published(3,7),published(4,7),published(2,6,[],{...policy,mode:'shadow'})]){
  assert.equal(check.conclusion,'failure');
  assert.equal(await readAdaptiveCouncilDecision(check,target),null);
  assert.equal(await readAdaptiveCouncilOutageMerge(check,target),null);
 }
});

test('outage diagnostics reject spoofed or stale evidence and inconsistent envelopes',async()=>{
 const check=published(2,7,models);
 for(const bad of [
  {...check,app:{id:15368,slug:'github-actions'}},
  {...check,head_sha:MAIN},
  {...check,conclusion:'failure'},
  {...check,output:{...check.output,title:'unexpected title'}},
  ...[['**PR:** #613','**PR:** #612'],['**Security-sensitive paths:** none','**Security-sensitive paths:** src/security/a.js'],
  ['**Role approvals:** 7/7','**Role approvals:** 6/7'],['**Held roles:** none','**Held roles:** Skeptic'],
  ['**Model hold/unavailable:** Builder, Skeptic, Sentinel','**Model hold/unavailable:** Builder, Skeptic'],
  ['**Adaptive shadow SHA-256:** ','**Adaptive shadow SHA-256:** 0'],
  ['**Decision:** accepted-adaptive','**Decision:** accepted-adaptive\n**Decision:** accepted-adaptive']]
   .map(([a,b])=>({...check,output:{...check.output,summary:check.output.summary.replace(a,b)}}))
 ]){
  assert.equal(await readAdaptiveCouncilOutageMerge(bad,target),null);
  assert.equal(await readAdaptiveCouncilDecision(bad,target),null);
 }
 assert.equal(await readAdaptiveCouncilOutageMerge(check,{...target,baseSha:MAIN}),null);
 assert.equal((await buildReleaseProof({commitSha:MAIN,sourcePr:{...sourcePr,merge_commit_sha:HEAD},
  councilCheck:check,integrationBaseSha:BASE,ci,deployment})).council.adaptiveOutageMerge,undefined);
});
