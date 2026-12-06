import {canonicalBranchPlan,branchGrantRequest,validatePreparedBranchCanary,
 createBranchIdentity,createProviderWriteGuard,executeBranchWrite,createBranchAuditRecorder}
 from 'lib/github-branch-canary.js';
import {verifyAndReserveBranchPasskey} from 'lib/github-branch-passkey.js';
import {runMasterPipeline,createCanaryCommitOperation,createCanaryLineageVerifier}
 from 'lib/master-pipeline.js';
import {createHash} from 'node:crypto';

// The passkey is a distinct authority lane, not a fabricated delegated grant.
// All adapters are server-owned; only a fresh verified reservation can reach
// the existing write guard. Never export a dispatch-from-reservation entrypoint.
const POLICY=createHash('sha256').update('ultron.412.owner-signed-hatchable-branch-canary.v1').digest('hex');
const REPO='michaeljwilliams0123/Ultron.MW';
const MAIN='https://api.github.com/repos/'+REPO+'/git/ref/heads/main';
const PERSONA=Object.freeze({role:'Builder',authorName:'Ultron.MW [Builder]',
 authorEmail:'ultron-mw-builder@system.local'});
const DENIED=()=>{throw Error('passkey-branch-authorization-rejected');};
const LIVE_SQL=`SELECT c.expires_at
 FROM github_idempotent_executions e
 JOIN brain_authority_grants g ON g.grant_id=e.grant_id
 JOIN brain_owner_passkey_challenges c ON c.grant_id=g.grant_id
 JOIN brain_owner_passkeys k ON k.credential_id=c.credential_id
 JOIN brain_github_approval_nonces n ON n.nonce=g.grant_id
 JOIN brain_owner_autonomy_profile a ON a.id=1
 JOIN brain_runtime_control r ON r.id=1
 WHERE e.idempotency_key=$1 AND e.grant_id=$2 AND e.target_branch=$3
 AND e.operation_digest=$4 AND e.repository='michaeljwilliams0123/Ultron.MW'
 AND e.persona_role='builder' AND e.state IN ('reserved','in_flight')
 AND g.actor='worker:builder' AND g.operation='repair.branch.create'
 AND g.objective_id=$1 AND g.resource=$5 AND g.policy_sha=$6
 AND g.expires_at=c.expires_at
 AND c.credential_id=$7 AND k.revoked_at IS NULL AND c.used_at IS NOT NULL
 AND c.actor='mcp:ultron' AND c.objective_id=$1
 AND c.operation='repair.branch.create' AND c.resource=$5 AND c.policy_sha=$6
 AND NOT c.administrative_change AND c.expires_at>clock_timestamp()
 AND n.operation='repair.branch.create' AND n.target_resource=$5
 AND n.expires_at=c.expires_at
 AND a.owner='michaeljwilliams0123' AND a.preset IN ('build','release')
 AND a.version=c.profile_version AND r.version=c.stop_version
 AND NOT r.paused AND a.max_paid_cents=0
 AND jsonb_exists(a.allowed_operations,'repair.branch.create')`;

export async function runBranchPasskeyCanary({db,prepared:raw,proof,appCredentials,
 fetchImpl=globalThis.fetch,clock=Date.now,isEnabled=async()=>false}={}){
 let prepared,identity;
 try{
  if(typeof db?.query!=='function'||typeof fetchImpl!=='function'||typeof clock!=='function'||typeof isEnabled!=='function')DENIED();
  prepared=validatePreparedBranchCanary(raw);
  identity=createBranchIdentity({appCredentials,fetchImpl,clock});
 }catch{return {ok:false,http:400,status:'held',error:'passkey-canary-request-invalid'};}
 const plan=canonicalBranchPlan(prepared),request=branchGrantRequest(prepared);
 const idempotencyKey=request.objectiveId;
 // Snapshot request fields before crossing any await. The proof is never
 // returned, logged, or passed to the provider.
 const p=proof&&typeof proof==='object'?Object.freeze({...proof}):null;
 try{if(await isEnabled()!==true)DENIED();}catch{return {ok:false,http:503,status:'held',error:'mobile-passkey-disabled',idempotencyKey};}
 const reservation=await verifyAndReserveBranchPasskey({db,prepared,proof:p});
 if(!reservation.ok)return {ok:false,http:403,status:'held',error:reservation.reason,idempotencyKey};
 const grantId=reservation.grantId,credentialId=p.credentialId;
 let phase='reserved',token=null;
 const authorization=Object.freeze({async verify(intent){
  if(!intent||intent.idempotencyKey!==idempotencyKey||intent.repository!==REPO||
   intent.targetBranch!==prepared.branch||intent.sourceSha!==prepared.sourceSha||
   intent.operationDigest!==prepared.planSha256||intent.personaRole!=='builder'||!token)DENIED();
  // Source recheck before every guarded write, in addition to the existing
  // commit operation's initial preflight. This is not a cross-provider lock.
  let main;
  try{const res=await fetchImpl(MAIN,{method:'GET',redirect:'error',signal:AbortSignal.timeout(15000),
   headers:{Authorization:'Bearer '+token,Accept:'application/vnd.github+json',
    'X-GitHub-Api-Version':'2022-11-28'}});
   if(res.ok)main=await res.json();
  }catch{DENIED();}
  if(main?.object?.type!=='commit'||main.object.sha!==prepared.sourceSha)DENIED();
  let rows;
  try{rows=(await db.query(LIVE_SQL,[idempotencyKey,grantId,prepared.branch,
   prepared.planSha256,request.resource,POLICY,credentialId]))?.rows;}catch{DENIED();}
  try{if(await isEnabled()!==true)DENIED();}catch{DENIED();}
  const expires=rows?.length===1?Date.parse(rows[0].expires_at):NaN;
  if(!Number.isFinite(expires)||!Number.isFinite(clock())||expires<=clock())DENIED();
  return Object.freeze({verified:true,operationDigest:prepared.planSha256,
   repository:REPO,targetBranch:prepared.branch,personaRole:'builder',
   expiresAt:new Date(expires).toISOString()});
 }});
 const guard=createProviderWriteGuard(fetchImpl);
 const lineage=createCanaryLineageVerifier({fetchImpl:guard.fetch});
 const dispatch=async(objective,options)=>{
  if(objective!==plan.parameters.objective||options.prepareOnly!==true||
   options.enforceSignedApproval!==true||options.requiresResponse!==true||
   options.taskId!==prepared.taskId||options.targetBranch!==prepared.branch||
   options.sourceSha!==prepared.sourceSha||options.operationDigest!==prepared.planSha256)DENIED();
  return Object.freeze({stage:'prepared',taskId:options.taskId,targetBranch:options.targetBranch,
   sourceSha:options.sourceSha,operationDigest:options.operationDigest});
 };
 Object.defineProperty(dispatch,'supportsPrepareOnly',{value:true});
 try{
  const result=await runMasterPipeline({payload:plan,signedGrant:{nonce:grantId},
   nonce:grantId,signature:p.signature,activeAgentRole:'Builder'},{
   createVerifiedGitHubClient:async()=>identity,
   enforceSignedApprovalAndTagPersona:async(input,client)=>{
    if(input.nonce!==grantId||JSON.stringify(input.payload)!==JSON.stringify(plan))DENIED();
    if(await isEnabled()!==true)DENIED();
    token=await client.getTokenForScope('repair.branch.create');
    return Object.freeze({authorized:true,token,executionPayload:plan,persona:PERSONA});
   },
   dispatchHeadlessTask:dispatch,
   executeIdempotentGitHubWrite:(task,t,persona,operation,services)=>
    executeBranchWrite(task,t,persona,operation,{...services,clock,writeGuard:guard,
     onPhase:value=>{phase=value;},
     inspect:({token:t,intent,commitSha})=>lineage({token:t,branch:intent.targetBranch,
      sourceSha:intent.sourceSha,commitSha,operationDigest:intent.operationDigest})}),
   verifyPostConditionsAndStoreReceipt:createBranchAuditRecorder({db,sourceSha:prepared.sourceSha,
    readback:async args=>lineage({token:await identity.getReadToken(),...args})}),
   gitOperation:createCanaryCommitOperation({fetchImpl:guard.fetch}),
   verifyRemoteLineage:lineage,durableServices:{db,authorization}
  });
  return {ok:true,http:201,status:'success',idempotencyKey,grantId,
   branch:result.branch,commitSha:result.commitSha,auditSha256:result.auditSha256,
   providerReadbackStatus:'matched',productionAccepted:false};
 }catch(error){
  if(error?.canary)return {ok:false,http:error.canary.http,status:error.canary.status??'held',
   error:error.canary.error,idempotencyKey,grantId};
  if(phase==='completed')return {ok:false,http:202,status:'completed-unaudited',
   error:'post-conditions-unverified',idempotencyKey,grantId};
  if(phase==='dispatched')return {ok:false,http:202,status:'reconcile-required',
   error:'provider-outcome-unresolved',idempotencyKey,grantId};
  return {ok:false,http:503,status:'reserved',error:'canary-dispatch-unavailable',
   idempotencyKey,grantId};
 }
}
