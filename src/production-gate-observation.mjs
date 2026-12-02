/** Advisory projection of separately collected readbacks. No authority,
 * provider requests, writes, or new ledger. Inputs are NOT authenticated by
 * this function; only the existing canonical readback paths can prove gates. */
const SHA=/^[a-f0-9]{40}$/;
const integer=v=>Number.isSafeInteger(v)&&v>=0;
const positive=v=>integer(v)&&v>0;
const validSlot=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:00Z$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(Date.parse(v)).toISOString().slice(0,13)+':00Z'===v;
const fields=['expectedSlots','recordedSlots','missingSlots','completedSlots','pendingSlots','historicalReconciled','pickupSloBreaches','onTimeFirstAttemptCandidates','onTime60sFirstAttemptCandidates'];
function window(w,n){
 if(w?.windowHours!==n||!validSlot(w.windowEndSlot)||!fields.every(k=>integer(w[k]))||
  w.expectedSlots!==n||w.recordedSlots+w.missingSlots!==n||
  w.completedSlots+w.pendingSlots>w.recordedSlots||w.historicalReconciled>w.recordedSlots||
  w.pickupSloBreaches>w.recordedSlots||w.onTimeFirstAttemptCandidates>w.completedSlots||
  w.onTime60sFirstAttemptCandidates>w.onTimeFirstAttemptCandidates)return null;
 return {windowHours:n,windowEndSlot:w.windowEndSlot,...Object.fromEntries(fields.map(k=>[k,w[k]]))};
}
export function analyzeProductionObservation(input={}){
 const sourceSha=typeof input.sourceSha==='string'&&SHA.test(input.sourceSha)?input.sourceSha:null;
 const observedAt=typeof input.observedAt==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(input.observedAt)&&Number.isFinite(Date.parse(input.observedAt))&&new Date(input.observedAt).toISOString()===input.observedAt?input.observedAt:null;
 const gates=[];
 const add=(id,disposition,reason,nextAction,metrics)=>gates.push({id,disposition,reason,nextAction,...(metrics?{metrics}:{})});
 const release=input.release;
 const exact=!!(sourceSha&&observedAt&&release?.schema==='ultron.release-proof.v1'&&release.commitSha===sourceSha);
 const ci=exact?release.ci:null,council=exact?release.council:null;
 if(ci?.verified===true&&ci.workflowId===388875616&&positive(ci.runId))add('exact-main-ci','pass','readback-reports-exact-main-verified','retain-evidence',{runId:ci.runId});
 else add('exact-main-ci','unknown','exact-main-ci-not-verified','observe-existing-run');
 if(council?.verified===true&&council.quorum==='7/7'&&council.publisherAppId===5765239&&positive(council.checkRunId)&&council.ownerExceptionUsed===false)
  add('strict-council','pass','readback-reports-strict-quorum','retain-evidence',{checkRunId:council.checkRunId});
 else add('strict-council','unknown','strict-quorum-not-established','independent-exact-head-review');
 const dep=exact?release.deployment:null,details=exact?release.driftDetails:null;
 const deploymentParityVerified=dep?.verified===true&&dep.sourceSha===sourceSha&&(input.liveTarget===undefined||dep.target===input.liveTarget)&&/^deployment:[1-9][0-9]*$/.test(dep.receiptId||'')&&release.lifecycle?.verifiedDeployedSourceParity===true&&details?.deploymentReceiptRecorded===true&&details.independentManifestReadback===true;
 if(deploymentParityVerified)
  add('deployment-parity','pass','readback-reports-exact-source-parity','retain-evidence',{receiptId:dep.receiptId});
 else if(exact&&dep?.verified===false&&typeof input.liveTarget==='string'&&/^hatchable-v[1-9][0-9]*$/.test(input.liveTarget)&&input.deployedReceipt?.target===input.liveTarget&&input.deployedReceipt.independentReadback===true&&positive(input.deployedReceipt.id)&&SHA.test(input.deployedReceipt.sourceSha||'')&&input.deployedReceipt.sourceSha!==sourceSha)
  add('deployment-parity','fail','previous-receipt-source-differs-from-current-main','reconcile-live-manifest-and-authorized-release',{previousReceiptId:input.deployedReceipt.id,previousSourceSha:input.deployedReceipt.sourceSha});
 else add('deployment-parity','unknown','exact-source-manifest-not-verified','reconcile-live-manifest');
 // Release proof and explicit owner authority are separate observations.
 const owner=exact?release.lifecycle?.ownerAuthorizedProductionRelease:null;
 const verifiedRelease=release?.verified===true&&release.status==='verified'&&deploymentParityVerified;
 const ownerVerified=verifiedRelease&&release.lifecycle?.authorizedSourceMerge===true&&owner===true&&
  typeof dep.target==='string'&&/^hatchable-v[1-9][0-9]*$/.test(dep.target)&&
  typeof dep.artifactDigest==='string'&&/^sha256:[a-f0-9]{64}$/.test(dep.artifactDigest);
 const claim=input.standingReleaseClaim;
 const standingVerified=verifiedRelease&&release.lifecycle?.authorizedSourceMerge===true&&owner===false&&
  claim?.authorityKind==='standing-policy-v1'&&claim.decision==='authorized'&&claim.exactBinding===true&&claim.independentReadback===true&&
  positive(claim.policyVersion)&&claim.receiptId===dep.receiptId&&claim.sourceSha===sourceSha&&
  typeof dep.target==='string'&&/^hatchable-v[1-9][0-9]*$/.test(dep.target)&&claim.target===dep.target&&
  typeof dep.artifactDigest==='string'&&/^sha256:[a-f0-9]{64}$/.test(dep.artifactDigest)&&claim.artifactDigest===dep.artifactDigest;
 if(ownerVerified)
  add('owner-release-authorization','pass','readback-reports-owner-authorized-release','retain-evidence');
 else if(verifiedRelease&&owner===false)
  add('owner-release-authorization','inconclusive',standingVerified?'standing-policy-release-not-owner-grant':'owner-grant-not-reported-alternative-authority-unverified','verify-release-authority-kind');
 else add('owner-release-authorization','unknown','owner-release-evidence-incomplete','verify-release-authority-kind');
 if(standingVerified)
  add('standing-release-authorization','pass','readback-reports-exact-standing-policy-claim','retain-evidence',{receiptId:dep.receiptId,policyVersion:claim.policyVersion});
 else if(ownerVerified)
  add('standing-release-authorization','inconclusive','owner-grant-reported-standing-policy-not-established','retain-owner-grant-evidence');
 else add('standing-release-authorization','unknown','standing-policy-evidence-unavailable-or-mismatched','observe-existing-authorized-claim');
 const s=input.scheduler;
 const a=s?.schema==='ultron.scheduler-audit.v1'?window(s.last24h,24):null;
 const b=s?.schema==='ultron.scheduler-audit.v1'?window(s.last7d,168):null;
 // The canonical scheduler audit closes slots 32 minutes after the hour.
 const expectedEnd=observedAt?new Date(Math.floor((Date.parse(observedAt)-32*60*1000)/3600000)*3600000).toISOString().slice(0,13)+':00Z':null;
 if(!a||!b||a.windowEndSlot!==b.windowEndSlot||a.windowEndSlot!==expectedEnd)add('scheduler','unknown','closed-window-aggregates-unavailable-or-inconsistent','observe-natural-slots');
 else if(a.pickupSloBreaches||b.pickupSloBreaches)add('scheduler','fail','observed-pickup-breaches','diagnose-dispatch-vs-pickup',{last24h:a,last7d:b});
 else add('scheduler','inconclusive','aggregate-candidates-do-not-prove-full-lifecycle','verify-natural-windows-and-recovery',{last24h:a,last7d:b});
 const repairs=input.repair;
 if(repairs?.schema!=='ultron.autonomous-repairs.status.v1'||repairs.ok!==true||!Array.isArray(repairs.items)||repairs.items.length>50)
  add('repair','unknown','repair-ledger-unavailable','observe-existing-ledger');
 else if(repairs.items.some(r=>r?.recoveryMode==='readback-only'))add('repair','unknown','uncertain-in-flight-effect','reconcile-only');
 else add('repair','inconclusive',repairs.items.length===0?'no-repair-inventory-observed':'repair-inventory-not-full-release-proof','prove-bounded-authorized-repair',{observedItems:repairs.items.length});
 if(input.composio?.status===503&&input.composio.error==='composio-ingress-unconfigured')add('composio','blocked','ingress-configuration-unavailable','enroll-provider-binding');
 else if(input.composio?.status===403)add('composio','inconclusive','unsigned-denial-not-signed-delivery-proof','prove-authenticated-delivery');
 else add('composio','unknown','signed-delivery-not-independently-proven','observe-signed-delivery');
 for(const [id,reason] of [['scoped-github-write','grant-write-readback-recovery-not-collected'],['reef','independent-held-out-results-not-collected'],['admin-operator','sandbox-mutation-compensation-not-collected'],['agent-invocation','six-live-worker-executions-not-collected']])
  add(id,'unknown',reason,'collect-existing-authorized-evidence');
 return {schema:'ultron.production-gate-observation.v1',sourceSha,observedAt,authority:'advisory-readback-projection',productionAccepted:false,gates};
}
