import test from 'node:test';
import assert from 'node:assert/strict';
import {classifyManifestDiagnostic, readCanonicalReleaseProof} from '../cloud/hatchable/lib/release-proof-readback.js';

const sha = 'a'.repeat(40);
const secret = 'SYNTHETIC_SECRET_MUST_NOT_APPEAR';
const ownerError = {lane:'owner-grant-v1',error:'owner-receipt-lookup-failed'};
const standingError = {lane:'standing-policy-v1',error:'standing-receipt-lookup-failed'};
const receipt = {id:1,target:'hatchable-v1',source_sha:sha,
 artifact_digest:'sha256:'+'b'.repeat(64),manifest_file_count:1,independent_readback:true};

test('classifyManifestDiagnostic distinguishes not-attempted, unavailable, mismatch, and matched', () => {
 const cases = [
  [{deploymentRow:null,liveManifest:null,receiptLookupState:'missing'},
   {manifestStatus:'not-attempted',manifestReason:'no-signed-deployment-receipt',deploymentState:'not-attempted'}],
  [{deploymentRow:null,liveManifest:null,receiptLookupState:'unavailable'},
   {manifestStatus:'unavailable',manifestReason:'receipt-lookup-unavailable',deploymentState:'unavailable'}],
  [{deploymentRow:null,liveManifest:null,receiptLookupState:'partial-error'},
   {manifestStatus:'unavailable',manifestReason:'receipt-lookup-unavailable',deploymentState:'unavailable'}],
  [{deploymentRow:receipt,liveManifest:{verified:false,state:'manifest-drift-detected',reason:'live-artifact-digest-mismatch'},receiptLookupState:'verified'},
   {manifestStatus:'mismatch',manifestReason:'live-artifact-digest-mismatch',deploymentState:'manifest-drift-detected'}],
  [{deploymentRow:receipt,liveManifest:{verified:false,state:'receipt-only-unverified',reason:'hatchable-manifest-reader-unconfigured'},receiptLookupState:'partial-error'},
   {manifestStatus:'unavailable',manifestReason:'hatchable-manifest-reader-unconfigured',deploymentState:'receipt-only-unverified'}],
  [{deploymentRow:receipt,liveManifest:{verified:true,state:'live-manifest-verified'},receiptLookupState:'verified'},
   {manifestStatus:'matched',manifestReason:'matched',deploymentState:'live-manifest-verified'}],
 ];
 for (const [input,expected] of cases) assert.deepEqual(classifyManifestDiagnostic(input),expected);
});

function makeApi() {
 const root='/repos/michaeljwilliams0123/Ultron.MW';
 return {async call(name,args) {
  assert.equal(name,'github_operator');
  assert.equal(args.method,'GET');
  const path=args.path;
  if(path===root+'/git/ref/heads/main') return {status:200,body:{object:{sha}}};
  if(path===root+'/actions/workflows/verify.yml/runs') return {status:200,body:{workflow_runs:[]}};
  if(path===root+'/pulls'||path===root+'/commits/'+sha+'/pulls') return {status:200,body:[]};
  throw Error('unexpected fixture path: '+path);
 }};
}

async function observe({owner='missing',standing='missing'}={}) {
 const calls=[];
 const db={async query(sql,params) {
  if(!String(sql).includes('brain_deployment_release_receipts')) return {rows:[]};
  const lane=String(sql).includes('brain_autonomous_release_claims')?'standing':'owner';
  calls.push(lane);
  assert.equal(params[0],sha);
  const outcome=lane==='owner'?owner:standing;
  if(outcome==='error') throw Error('connection refused: '+secret);
  return {rows:outcome==='found'?[receipt]:[]};
 }};
 const proof=await readCanonicalReleaseProof({db,config:{get:async()=>''},api:makeApi()});
 assert.deepEqual(calls,['owner','standing']);
 assert.equal(proof.commitSha,sha);
 assert.equal(proof.verified,false);
 return proof;
}

test('missing receipt distinguishes not-attempted from unavailable', async()=>{
 const proof=await observe();
 assert.equal(proof.driftDetails.receiptLookupState,'missing');
 assert.equal(proof.driftDetails.receiptLookupErrors,null);
 assert.equal(proof.driftDetails.manifestStatus,'not-attempted');
 assert.equal(proof.observation.deploymentState,'not-attempted');
});

test('both failed receipt lookups expose only stable codes, never raw errors', async()=>{
 const proof=await observe({owner:'error',standing:'error'});
 assert.equal(proof.driftDetails.receiptLookupState,'unavailable');
 assert.deepEqual(proof.driftDetails.receiptLookupErrors,[ownerError,standingError]);
 assert.equal(proof.driftDetails.manifestStatus,'unavailable');
 assert.equal(proof.observation.deploymentState,'unavailable');
 assert.equal(JSON.stringify(proof).includes(secret),false);
});

test('single-lane failures distinguish missing and found receipts without leaking errors', async()=>{
 for(const [options,expectedError,found] of [
  [{owner:'error'},ownerError,false],
  [{standing:'error'},standingError,false],
  [{owner:'found',standing:'error'},standingError,true],
  [{owner:'error',standing:'found'},ownerError,true],
 ]) {
  const proof=await observe(options);
  assert.equal(proof.driftDetails.receiptLookupState,'partial-error');
  assert.deepEqual(proof.driftDetails.receiptLookupErrors,[expectedError]);
  assert.equal(proof.driftDetails.deploymentReceiptRecorded,found);
  assert.equal(proof.driftDetails.manifestStatus,'unavailable');
  assert.equal(JSON.stringify(proof).includes(secret),false);
 }
});
