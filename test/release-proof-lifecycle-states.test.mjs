import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {buildReleaseProof} from '../src/evidence/release-proof.mjs';
const commitSha='e'.repeat(40),head='a'.repeat(40),digest='sha256:'+'b'.repeat(64);
const repo={id:1424939667,full_name:'michaeljwilliams0123/Ultron.MW'};
const ci={verified:true,status:'verified',headSha:commitSha,workflowId:388875616,runId:42};
const sourcePr={number:623,state:'closed',draft:false,merged_at:'2026-11-30T18:01:50Z',merge_commit_sha:commitSha,head:{sha:head,repo},base:{ref:'main',repo}};
const summary=['**Decision:** owner-authorized-native','**PR:** #623','**Head:** '+head,'**Role approvals:** 0/7','**Held roles:** Builder, Skeptic, Steward, Predictor, Generator, Sentinel, Companion','**Model hold/unavailable:** none','**Security-sensitive paths:** cloud/hatchable/public/passkey-owner.html'].join('\n');
const councilCheck={id:142062597564,name:'ultron/council-7of7',head_sha:head,status:'completed',conclusion:'success',app:{id:5765239,slug:'ultron-council-gate'},output:{title:'GitHub owner authorization #7287150886 (merge only)',summary}};
const deployment={target:'hatchable-v179',sourceSha:commitSha,artifactDigest:digest,receiptId:'deployment:17',independentReadback:true};
const args={commitSha,ci,sourcePr,councilCheck};
test('actual native merge-only check and canonical squash lineage are recognized without release clearance',async()=>{
 const p=await buildReleaseProof(args);assert.equal(p.lifecycle.authorizedSourceMerge,true);assert.equal(p.lifecycle.verifiedDeployedSourceParity,false);assert.equal(p.lifecycle.ownerAuthorizedProductionRelease,false);assert.equal(p.verified,false);
});
test('same App success with malformed decision, wrong PR or stale lineage is not merge evidence',async()=>{
 for(const x of [{councilCheck:{...councilCheck,output:{...councilCheck.output,summary:summary.replace('#623','#999')}}},{councilCheck:{...councilCheck,output:{...councilCheck.output,title:'Unknown success'}}},{sourcePr:{...sourcePr,merge_commit_sha:'c'.repeat(40)}},{councilCheck:{...councilCheck,conclusion:'failure'}},{sourcePr:null,prNumber:623}])assert.equal((await buildReleaseProof({...args,...x})).lifecycle.authorizedSourceMerge,false);
});
test('independent parity is separate from exact owner-grant receipt and caller boolean is not autonomy proof',async()=>{
 const p=await buildReleaseProof({...args,deployment,autonomousClaimVerified:true});assert.equal(p.lifecycle.verifiedDeployedSourceParity,true);assert.equal(p.lifecycle.ownerAuthorizedProductionRelease,false);assert.equal(p.lifecycle.autonomousProductionAcceptance,false);
 const owner=await buildReleaseProof({...args,deployment:{...deployment,authorityKind:'owner-grant-v1'}});assert.equal(owner.lifecycle.ownerAuthorizedProductionRelease,true);assert.equal(owner.verified,false);
 const stale=await buildReleaseProof({...args,deployment:{...deployment,authorityKind:'owner-grant-v1',sourceSha:'c'.repeat(40)}});assert.equal(stale.lifecycle.ownerAuthorizedProductionRelease,false);
});
test('existing proof digest excludes additive lifecycle and lifecycle has separate digest',async()=>{
 const p=await buildReleaseProof({...args,deployment});const {lifecycle,lifecycleSha256,evidenceSha256,...original}=p;
 const h=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
 assert.equal(evidenceSha256,h(original));assert.equal(lifecycleSha256,h({commitSha,evidenceSha256,lifecycle}));
});
