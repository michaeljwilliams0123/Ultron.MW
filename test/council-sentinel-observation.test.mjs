import test from 'node:test';
import assert from 'node:assert/strict';
import {buildSentinelObservation, verifySentinelObservation} from '../src/council-sentinel-observation.mjs';

const repository='michaeljwilliams0123/Ultron.MW';
const id=1424939667;
const endpoint='/repos/'+repository+'/git/ref/heads/main';
const sha='a'.repeat(40);
const request={role:'Sentinel',op:'github.repo.inspect',objectiveId:'sentinel-read-12',sourceSha:sha};
const ref={ref:'refs/heads/main',object:{type:'commit',sha}};
const evidence={first:{endpoint,response:ref},metadata:{endpoint:'/repos/'+repository,
 response:{id,full_name:repository,default_branch:'main'}},last:{endpoint,response:ref}};
test('matching exact-main reads produce a verifiable observation, not identity or authority',()=>{
 const first=buildSentinelObservation(request,evidence);
 assert.equal(first.ok,true);
 assert.equal(verifySentinelObservation(first.receipt,request,evidence),true);
 assert.equal(first.receipt.repositoryId,id);
 assert.equal(first.receipt.observedSha,sha);
 assert.equal(first.receipt.provenance,'worker-observation');
 assert.equal(first.receipt.independentReview,false);
 assert.equal(first.receipt.appReceipt,false);
 assert.equal(first.receipt.authorizesExecution,false);
});
test('reject endpoint substitution, repository mismatch, ref drift, and tag objects',()=>{
 const cases=[
  {...evidence,last:{...evidence.last,endpoint:endpoint+'?x=1'}},
  {...evidence,metadata:{...evidence.metadata,response:{...evidence.metadata.response,id:1}}},
  {...evidence,metadata:{...evidence.metadata,response:{...evidence.metadata.response,full_name:'another/repo'}}},
  {...evidence,metadata:{...evidence.metadata,response:{...evidence.metadata.response,default_branch:'stable'}}},
  {...evidence,last:{endpoint,response:{...ref,ref:'refs/heads/dev'}}},
  {...evidence,last:{endpoint,response:{...ref,object:{type:'commit',sha:'b'.repeat(40)}}}},
  {...evidence,first:{endpoint,response:{...ref,object:{type:'tag',sha}}}},
 ];
 for(const reads of cases) assert.equal(buildSentinelObservation(request,reads).ok,false);
 assert.equal(buildSentinelObservation({...request,sourceSha:'b'.repeat(40)},evidence).ok,false);
 assert.equal(buildSentinelObservation({...request,role:'Builder'},evidence).ok,false);
});
test('reconciliation rejects tampered provenance and copied receipts for another objective',()=>{
 const {receipt}=buildSentinelObservation(request,evidence);
 assert.equal(verifySentinelObservation({...receipt,appReceipt:true},request,evidence),false);
 assert.equal(verifySentinelObservation({...receipt,verified:true},request,evidence),false);
 assert.equal(verifySentinelObservation(receipt,{...request,objectiveId:'sentinel-read-99'},evidence),false);
 assert.equal(verifySentinelObservation({...receipt,observationDigest:'c'.repeat(64)},request,evidence),false);
});
