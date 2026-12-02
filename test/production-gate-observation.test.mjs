import test from 'node:test';
import assert from 'node:assert/strict';
import {analyzeProductionObservation} from '../src/production-gate-observation.mjs';
const sha='a'.repeat(40);
const window=(n)=>({windowHours:n,windowEndSlot:'2026-12-02T00:00Z',expectedSlots:n,recordedSlots:n,missingSlots:0,completedSlots:n,pendingSlots:0,historicalReconciled:0,pickupSloBreaches:0,onTimeFirstAttemptCandidates:n,onTime60sFirstAttemptCandidates:n});
const input=()=>({sourceSha:sha,observedAt:'2026-12-02T01:24:06.423Z',
 release:{schema:'ultron.release-proof.v1',commitSha:sha,ci:{verified:true,workflowId:388875616,runId:1},council:{verified:true,quorum:'7/7',publisherAppId:5765239,checkRunId:2,ownerExceptionUsed:false},deployment:{verified:true,sourceSha:sha,receiptId:'deployment:12'},lifecycle:{authorizedSourceMerge:true,verifiedDeployedSourceParity:true,ownerAuthorizedProductionRelease:true},driftDetails:{deploymentReceiptRecorded:true,independentManifestReadback:true}},
 scheduler:{schema:'ultron.scheduler-audit.v1',last24h:window(24),last7d:window(168),acceptance:'not-established'},
 repair:{schema:'ultron.autonomous-repairs.status.v1',ok:true,items:[]},
 composio:{status:503,error:'composio-ingress-unconfigured'}});
const row=(r,id)=>r.gates.find(g=>g.id===id);
test('a readback snapshot never converts individual positive checks into autonomous acceptance',()=>{
 const r=analyzeProductionObservation(input());
 for(const id of ['exact-main-ci','strict-council','deployment-parity'])assert.equal(row(r,id).disposition,'pass');
 assert.equal(row(r,'scheduler').disposition,'inconclusive');
 assert.equal(row(r,'repair').disposition,'inconclusive');
 assert.equal(row(r,'composio').disposition,'blocked');
 assert.equal(row(r,'agent-invocation').disposition,'unknown');
 assert.equal(r.productionAccepted,false);
});
test('wrong source, owner exception, missing manifest and scheduler breaches remain non-pass',()=>{
 const x=input();x.release.commitSha='b'.repeat(40);x.scheduler.last7d.pickupSloBreaches=1;
 const r=analyzeProductionObservation(x);
 assert.equal(row(r,'exact-main-ci').disposition,'unknown');
 assert.equal(row(r,'deployment-parity').disposition,'unknown');
 assert.equal(row(r,'scheduler').disposition,'fail');
 const y=input();y.release.council.quorum='owner-exception';y.release.council.ownerExceptionUsed=true;y.release.driftDetails.independentManifestReadback=false;
 const s=analyzeProductionObservation(y);
 assert.notEqual(row(s,'strict-council').disposition,'pass');
 assert.notEqual(row(s,'deployment-parity').disposition,'pass');
});
test('malformed aggregate, inconsistent windows and uncertain effects fail closed',()=>{
 const x=input();x.scheduler.last24h.pickupSloBreaches=null;x.repair.items=[{phase:'patch-dispatched',recoveryMode:'readback-only'}];
 const r=analyzeProductionObservation(x);
 assert.equal(row(r,'scheduler').disposition,'unknown');
 assert.equal(row(r,'repair').disposition,'unknown');
 assert.equal(row(r,'repair').nextAction,'reconcile-only');
 const y=input();y.scheduler.last7d.windowEndSlot='2026-12-01T23:00Z';
 assert.equal(row(analyzeProductionObservation(y),'scheduler').disposition,'unknown');
});
test('prior deployment receipt does not establish new exact-main parity; unknown webhook is not success',()=>{
 const x=input();x.release.deployment={verified:false};x.release.lifecycle={verifiedDeployedSourceParity:false};x.release.driftDetails={deploymentReceiptRecorded:false,independentManifestReadback:false};x.deployedReceipt={id:12,target:'hatchable-v183',sourceSha:'b'.repeat(40),independentReadback:true};x.liveTarget='hatchable-v183';x.composio={status:403};
 const r=analyzeProductionObservation(x);
 assert.equal(row(r,'deployment-parity').disposition,'fail');
 assert.equal(row(r,'composio').disposition,'inconclusive');
 assert.equal(r.productionAccepted,false);
});

test('historical receipt is not live drift evidence without matching live deployment inventory',()=>{
 const x=input();x.release.deployment={verified:false};x.release.lifecycle={verifiedDeployedSourceParity:false};x.release.driftDetails={deploymentReceiptRecorded:false,independentManifestReadback:false};
 x.deployedReceipt={id:12,target:'hatchable-v183',sourceSha:'b'.repeat(40),independentReadback:true};
 assert.equal(row(analyzeProductionObservation(x),'deployment-parity').disposition,'unknown');
 x.liveTarget='hatchable-v184';
 assert.equal(row(analyzeProductionObservation(x),'deployment-parity').disposition,'unknown');
});
test('conflicting current deployment target cannot establish parity',()=>{
 const x=input();x.release.deployment.target='hatchable-v184';x.liveTarget='hatchable-v183';
 assert.equal(row(analyzeProductionObservation(x),'deployment-parity').disposition,'unknown');
});
test('scheduler evidence must match the closed slot at observation time',()=>{
 const x=input();
 x.scheduler.last24h.windowEndSlot=x.scheduler.last7d.windowEndSlot='2026-12-01T23:00Z';
 assert.equal(row(analyzeProductionObservation(x),'scheduler').disposition,'unknown');
 const y=input();
 y.scheduler.last24h.windowEndSlot=y.scheduler.last7d.windowEndSlot='2026-12-02T01:00Z';
 assert.equal(row(analyzeProductionObservation(y),'scheduler').disposition,'unknown');
});

test('verified deployment parity is not owner release authorization',()=>{
 const x=input();
 x.release.status='verified';
 x.release.verified=true;
 x.release.deployment.target='hatchable-v184';
 x.release.deployment.artifactDigest='sha256:'+'c'.repeat(64);
 x.release.lifecycle.ownerAuthorizedProductionRelease=false;
 x.liveTarget='hatchable-v184';
 const r=analyzeProductionObservation(x);
 assert.equal(row(r,'deployment-parity').disposition,'pass');
 assert.equal(row(r,'owner-release-authorization').disposition,'inconclusive');
 assert.equal(row(r,'standing-release-authorization').disposition,'unknown');
 assert.equal(r.productionAccepted,false);
 x.release.lifecycle.ownerAuthorizedProductionRelease=true;
 assert.equal(row(analyzeProductionObservation(x),'owner-release-authorization').disposition,'pass');
 x.release.lifecycle.verifiedDeployedSourceParity=false;
 assert.equal(row(analyzeProductionObservation(x),'owner-release-authorization').disposition,'unknown');
});

test('standing policy readback binds to the exact verified release without claiming an owner grant',()=>{
 const x=input();
 x.release.status='verified';x.release.verified=true;
 x.release.deployment.target='hatchable-v184';
 x.release.deployment.receiptId='deployment:13';
 x.release.deployment.artifactDigest='sha256:'+'c'.repeat(64);
 x.release.lifecycle.authorizedSourceMerge=true;
 x.release.lifecycle.ownerAuthorizedProductionRelease=false;
 x.liveTarget='hatchable-v184';
 x.standingReleaseClaim={authorityKind:'standing-policy-v1',decision:'authorized',receiptId:'deployment:13',target:'hatchable-v184',sourceSha:sha,artifactDigest:x.release.deployment.artifactDigest,policyVersion:1,exactBinding:true,independentReadback:true};
 const r=analyzeProductionObservation(x);
 assert.equal(row(r,'standing-release-authorization').disposition,'pass');
 assert.equal(row(r,'owner-release-authorization').disposition,'inconclusive');
 assert.equal(r.productionAccepted,false);
 for(const [key,bad] of [['receiptId','deployment:12'],['sourceSha','b'.repeat(40)],['target','hatchable-v183'],['artifactDigest','sha256:'+'d'.repeat(64)],['exactBinding',false],['decision','denied'],['policyVersion',0],['independentReadback',false],['authorityKind','owner-grant-v1']]){
  const mismatched={...x,standingReleaseClaim:{...x.standingReleaseClaim,[key]:bad}};
  assert.equal(row(analyzeProductionObservation(mismatched),'standing-release-authorization').disposition,'unknown');
 }
 x.release.lifecycle.authorizedSourceMerge=false;
 assert.equal(row(analyzeProductionObservation(x),'standing-release-authorization').disposition,'unknown');
});

test('contradictory owner grant evidence cannot pass the authority gate',()=>{
 const x=input();
 x.release.status='verified';x.release.verified=true;
 x.release.deployment.target='hatchable-v184';
 x.release.deployment.artifactDigest='sha256:'+'c'.repeat(64);
 x.release.lifecycle.authorizedSourceMerge=false;
 x.liveTarget='hatchable-v184';
 assert.equal(row(analyzeProductionObservation(x),'owner-release-authorization').disposition,'unknown');
 x.release.lifecycle.authorizedSourceMerge=true;
 assert.equal(row(analyzeProductionObservation(x),'owner-release-authorization').disposition,'pass');
 x.release.deployment.artifactDigest='invalid';
 assert.equal(row(analyzeProductionObservation(x),'owner-release-authorization').disposition,'unknown');
});
