/** Read-only owner release-proof view.
 * The release is explicitly unverified until independent Council and
 * deployment readbacks exist; source CI alone is never promoted to release.
 */
import {collectConnectivity} from './connectivity-view.js';
import {buildReleaseProof} from './release-proof.js';
import {collectMergedCouncilReadback} from './release-github-readback.js';
import {findDeploymentReleaseReceipt} from './deployment-release-receipt.js';
import {verifyLiveHatchableManifest} from './hatchable-manifest-readback.js';
import {createAuthenticatedGithubReleaseFetch} from './github-operator-release-fetch.js';

function sanitizeLookupError(err, fallback) {
 const msg = typeof err?.message === 'string' && err.message.trim()
  ? err.message.trim().slice(0, 160)
  : fallback;
 return msg;
}

export function classifyManifestDiagnostic({deploymentRow, liveManifest, receiptLookupState}) {
 if (!deploymentRow) {
  if (receiptLookupState === 'unavailable' || receiptLookupState === 'partial-error') {
   return {
    manifestStatus: 'unavailable',
    manifestReason: 'receipt-lookup-unavailable',
    deploymentState: 'unavailable',
   };
  }
  return {
   manifestStatus: 'not-attempted',
   manifestReason: 'no-signed-deployment-receipt',
   deploymentState: 'not-attempted',
  };
 }
 if (liveManifest?.verified === true) {
  return {
   manifestStatus: 'matched',
   manifestReason: liveManifest.reason || 'matched',
   deploymentState: liveManifest.state || 'verified',
  };
 }
 if (liveManifest?.state === 'manifest-drift-detected') {
  return {
   manifestStatus: 'mismatch',
   manifestReason: liveManifest.reason || 'manifest-drift-detected',
   deploymentState: liveManifest.state,
  };
 }
 return {
  manifestStatus: 'unavailable',
  manifestReason: liveManifest?.reason || 'manifest-verification-unavailable',
  deploymentState: liveManifest?.state || 'receipt-only-unverified',
 };
}

export async function readCanonicalReleaseProof({db,config,api}){
 // Reuse connected dedicated GitHub OAuth. Anonymous fetch is rate-limited
 // to 60/hour and must never silently replace authenticated readback.
 const fetchGithub=createAuthenticatedGithubReleaseFetch({
  call:(name,args)=>api.call(name,args)
 });
 const observation=await collectConnectivity({db,fetchGithub});
 const sha=observation.github?.mainSha;
 if(!/^[a-f0-9]{40}$/.test(sha||'')){
  return {schema:'ultron.release-proof.v1',verified:false,
   status:'unverified-drift',reason:'current-main-not-observed'};
 }
 const ci=observation.ci;
 // Authenticated GitHub metadata independently binds a merged PR source head to
 // current main, then reads the dedicated Council App check on that source.
 // An absent, ambiguous or failed read remains unverified, never invented.
 const councilSource=await collectMergedCouncilReadback({commitSha:sha,fetchGithub});
 let deploymentRow=null,authorityKind=null;
 const receiptLookupErrors=[];
 try{
  deploymentRow=await findDeploymentReleaseReceipt({db,sourceSha:sha});
  if(deploymentRow)authorityKind="owner-grant-v1";
 }catch(err){
  receiptLookupErrors.push({lane:'owner-grant-v1',error:sanitizeLookupError(err,'owner-receipt-lookup-failed')});
 }
 // The standing-policy receipt is a separate, tightly scoped authority path.
 // Join the immutable claim, its policy and exact receipt/grant binding.
 try{
  const observed=await db.query(
   "SELECT r.id,r.target,r.source_sha,r.artifact_digest,r.manifest_file_count,r.independent_readback,r.grant_id FROM brain_deployment_release_receipts r JOIN brain_autonomous_release_claims c ON c.receipt_id=r.id JOIN brain_standing_release_policies p ON p.policy_id=c.policy_id JOIN brain_authority_grants g ON g.grant_id=r.grant_id WHERE r.source_sha=$1 AND r.independent_readback AND c.decision='authorized' AND c.project_id='proj_A6GCXRSKizko' AND c.target=r.target AND c.source_sha=r.source_sha AND c.artifact_digest=r.artifact_digest AND c.policy_sha256=r.policy_sha AND p.policy_sha256=c.policy_sha256 AND p.policy_version=c.policy_version AND g.actor='github:standing-policy-v1' AND g.operation='cloud.release-receipt.record' AND g.objective_id=r.receipt_key AND g.policy_sha=r.policy_sha AND g.resource='hatchable:deployment:proj_A6GCXRSKizko:'||r.target||':'||r.artifact_digest||':source:'||r.source_sha ORDER BY r.id DESC LIMIT 1",[sha]);
  const standing=observed?.rows?.[0];
  if(standing&&(!deploymentRow||Number(standing.id)>Number(deploymentRow.id))){deploymentRow=standing;authorityKind="standing-policy-v1";}
 }catch(err){
  receiptLookupErrors.push({lane:'standing-policy-v1',error:sanitizeLookupError(err,'standing-receipt-lookup-failed')});
 }
 const receiptLookupState=deploymentRow
  ?(receiptLookupErrors.length?'partial-error':'verified')
  :(receiptLookupErrors.length===2?'unavailable':(receiptLookupErrors.length===1?'partial-error':'missing'));
 const liveManifest=deploymentRow
  ?await verifyLiveHatchableManifest({deploymentRow,config,fetchGithub})
  :null;
 const manifestDiag=classifyManifestDiagnostic({deploymentRow,liveManifest,receiptLookupState});
 const deployment=deploymentRow?{
  target:deploymentRow.target,sourceSha:deploymentRow.source_sha,
  artifactDigest:deploymentRow.artifact_digest,
  receiptId:'deployment:'+String(deploymentRow.id),
  authorityKind,independentReadback:Boolean(liveManifest?.verified)
 }:{};
 const proof=await buildReleaseProof({commitSha:sha,
  ci:{verified:ci?.state==='observed'&&ci?.conclusion==='success',
   status:ci?.state==='observed'&&ci?.conclusion==='success'?'verified':'unavailable',
   headSha:ci?.sourceSha,workflowId:388875616,runId:ci?.runId},
  councilCheck:councilSource.councilCheck,
  integrationBaseSha:councilSource.integrationBaseSha,
  sourcePr:councilSource.sourcePr,deployment});
 const missingGates=[];
 if(!proof.ci.verified)missingGates.push('ci');
 if(!proof.council.verified)missingGates.push('council-7of7');
 if(!deploymentRow)missingGates.push('signed-deployment-receipt');
 if(!liveManifest?.verified)missingGates.push('independent-manifest-readback');
 return {...proof,
  driftDetails:{ciVerified:proof.ci.verified,councilVerified:proof.council.verified,
   deploymentReceiptRecorded:!!deploymentRow,
   receiptLookupState,
   receiptLookupErrors:receiptLookupErrors.length?receiptLookupErrors:null,
   independentManifestReadback:Boolean(liveManifest?.verified),
   manifestStatus:manifestDiag.manifestStatus,
   manifestReason:manifestDiag.manifestReason,
   sourceAttribution:liveManifest?.sourceAttribution||null,
   attestorRunId:liveManifest?.attestorRunId||null,
   attestorArtifactId:liveManifest?.attestorArtifactId||null,missingGates},
  observation:{ciState:ci?.state??'unavailable',
  councilSourceState:councilSource.councilCheck?'observed':'unavailable',
  receiptLookupState,
  deploymentState:manifestDiag.deploymentState,
  runtimeState:observation.runtime?.state??'unavailable'}};
}
