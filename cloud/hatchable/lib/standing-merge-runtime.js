import {createHash,createSign,randomUUID} from 'node:crypto';
import {prepareRoutineMergePolicy,ROUTINE_MERGE_DELEGATE_APP_ID} from './standing-merge-policy.js';
import {verifyDelegatedGrant} from './security-adjudicator.js';
import {observeMergeInventory} from '../../../src/merge-inventory-provider.mjs';
import {classifyMergeInventoryEvidence} from '../../../src/merge-inventory-admission.mjs';
import {classifyAdaptiveRisk} from '../../../src/council-adaptive-governance.mjs';
import {verifiedCouncilCheckInventory,selectCouncilCheckAttempts} from '../../../src/council-check-attempts.mjs';
import {readAdaptiveCouncilDecision,readAdaptiveCouncilOutageMerge} from '../../../src/evidence/release-proof.mjs';

const REPO='michaeljwilliams0123/Ultron.MW', REPO_ID=1424939667;
const GATE=5765239, DELEGATE=ROUTINE_MERGE_DELEGATE_APP_ID;
const SHA=/^[a-f0-9]{40}$/;
const deny=reason=>({ok:false,reason});
const iso=value=>new Date(value).toISOString();
const profileScope=`p.id=1 AND p.owner='michaeljwilliams0123' AND p.preset='release'
 AND p.max_paid_cents=0 AND jsonb_exists(p.allowed_operations,'pr.squash.merge')
 AND c.id=1 AND NOT c.paused`;
const liveScope=`${profileScope} AND p.version=a.profile_version AND c.version=a.stop_version
 AND k.revoked_at IS NULL AND a.delegate_app_id=5633654
 AND (a.expires_at IS NULL OR a.expires_at>clock_timestamp())
 AND NOT EXISTS(SELECT 1 FROM delegated_enrollment_revocations r WHERE r.activation_id=a.activation_id)
 AND NOT EXISTS(SELECT 1 FROM delegated_enrollment_activations n WHERE n.policy_version>a.policy_version)`;
const joins=`FROM delegated_enrollment_activations a
 JOIN brain_owner_passkeys k ON k.credential_id=a.credential_id
 JOIN brain_owner_autonomy_profile p ON p.id=1
 JOIN brain_runtime_control c ON c.id=1`;
const responseRows=result=>result?.rows||[];
async function signed(prepared,envelope,publicJwk,now){
 if(!prepared.ok||!envelope||typeof envelope.payload!=='string'||typeof envelope.signature!=='string')return null;
 try{
  const grant=await verifyDelegatedGrant({envelope,publicJwk,request:prepared.request,now:iso(now)});
  return grant.policySha===prepared.digest&&grant.profileVersion===prepared.policy.profileVersion&&
   grant.stopVersion===prepared.policy.stopVersion&&grant.administrativeChange===false?grant:null;
 }catch{return null;}
}
// TRUSTED HOST COMPOSITION ONLY. Never accept db, publicJwk, transport or
// installation identity from a model/tool payload. The owner signer remains
// external. No SQL row or owner preference alone confers execution authority.
export async function activateRoutineMergePolicy({db,policy,envelope,publicJwk}={}){
 try{
  const prepared=prepareRoutineMergePolicy(policy);
  if(!prepared.ok)return deny(prepared.reason);
  const proof=Object.freeze({payload:envelope?.payload,signature:envelope?.signature});
  const grant=await signed(prepared,proof,publicJwk,Date.now());
  if(!grant)return deny('owner-signature-required');
  const s=prepared.policy;
  const result=await db.query(`WITH authority AS MATERIALIZED (
   SELECT k.credential_id FROM brain_owner_autonomy_profile p
   JOIN brain_runtime_control c ON c.id=1 JOIN brain_owner_passkeys k ON k.credential_id=$8
   WHERE ${profileScope} AND p.version=$9 AND c.version=$10 AND k.revoked_at IS NULL
    AND $7::timestamptz>clock_timestamp() AND $11::timestamptz<=clock_timestamp()
    AND ($12::timestamptz IS NULL OR $12::timestamptz>clock_timestamp())
    AND NOT EXISTS(SELECT 1 FROM delegated_enrollment_activations WHERE policy_version>=$13)
   FOR SHARE OF p,c,k
  ), grant_row AS (
   INSERT INTO brain_authority_grants(grant_id,objective_id,actor,operation,resource,policy_sha,expires_at)
    SELECT $1,$2,$3,$4,$5,$6,$7::timestamptz FROM authority
    ON CONFLICT(grant_id) DO NOTHING RETURNING grant_id
  )
  INSERT INTO delegated_enrollment_activations(activation_id,enrollment_id,credential_id,approval_grant_id,
   publisher_app_slug,scope,max_risk_tier,daily_merge_limit,activated_by,activated_at,expires_at,
   policy_version,policy_sha256,profile_version,stop_version,delegate_app_id,policy_json,activation_envelope)
  SELECT $2,$2,$8,grant_id,'ultron-council-gate','tier0-2-routine',$14,$15,'owner:michaeljwilliams0123',
   clock_timestamp(),$12::timestamptz,$13,$6,$9,$10,5633654,$16::jsonb,$17::jsonb FROM grant_row
  RETURNING activation_id,policy_sha256`,[grant.grantId,s.policyId,grant.actor,grant.operation,grant.resource,
   prepared.digest,grant.expiresAt,s.ownerCredentialId,s.profileVersion,s.stopVersion,s.notBefore,s.expiresAt,
   s.policyVersion,s.maxRiskTier,s.dailyMergeLimit,JSON.stringify(s),JSON.stringify(proof)]);
  const row=responseRows(result)[0];
  return row?{ok:true,activationId:row.activation_id,policyDigest:row.policy_sha256}:deny('activation-denied-or-replayed');
 }catch{return deny('activation-unavailable');}
}

async function readActive(db,publicJwk,id){
 const row=responseRows(await db.query(`SELECT a.*,g.grant_id,g.actor,g.operation,g.resource,g.objective_id,g.policy_sha,g.expires_at AS grant_expires_at
  ${joins} JOIN brain_authority_grants g ON g.grant_id=a.approval_grant_id
  WHERE a.activation_id=$1 AND ${liveScope}`,[id]))[0];
 if(!row)return null;
 const p=prepareRoutineMergePolicy(row.policy_json);
 const grant=await signed(p,row.activation_envelope,publicJwk,new Date(row.activated_at).getTime());
 if(!grant||row.policy_sha256!==p.digest||row.policy_sha!==p.digest||row.grant_id!==grant.grantId||
  row.actor!==grant.actor||row.operation!==grant.operation||row.resource!==grant.resource||row.objective_id!==grant.objectiveId||
  iso(row.grant_expires_at)!==iso(grant.expiresAt)||row.activation_id!==p.policy.policyId||
  row.credential_id!==p.policy.ownerCredentialId||Number(row.policy_version)!==p.policy.policyVersion||
  Number(row.profile_version)!==p.policy.profileVersion||Number(row.stop_version)!==p.policy.stopVersion||
  (row.expires_at===null?null:iso(row.expires_at))!==p.policy.expiresAt||Number(row.max_risk_tier)!==p.policy.maxRiskTier||
  (row.daily_merge_limit===null?null:Number(row.daily_merge_limit))!==p.policy.dailyMergeLimit)return null;
 return p;
}

// Require actual native protected-branch enforcement, not just a green check
// obtained earlier. A missing app pin or unreadable protection is a hard hold.
export function hasStandingMergeProtection(protection){
 const checks=protection?.required_status_checks?.checks;
 return protection?.required_status_checks?.strict===true&&protection?.enforce_admins?.enabled===true&&
  Array.isArray(checks)&&['test','ultron/council-7of7'].every((context,i)=>
   checks.filter(c=>c?.context===context).length===1&&checks.some(c=>c.context===context&&c.app_id===[15368,GATE][i]));
}
function validActor(actor){
 return actor?.source==='github-installation-token-readback'&&actor.verified===true&&actor.appId===DELEGATE&&actor.repositoryId===REPO_ID&&
  Number.isSafeInteger(actor.installationId)&&actor.installationId>0&&actor.permissions?.contents==='write'&&actor.permissions?.metadata==='read'&&Object.keys(actor.permissions).length===2&&
  Date.parse(actor.expiresAt)>Date.now()+15000&&Date.parse(actor.expiresAt)<=Date.now()+3600000;
}
async function candidate(read,prNumber,policy){
 const pr=await read('/pulls/'+prNumber);
 if(pr?.number!==prNumber||pr.draft!==false||pr.mergeable!==true||pr.mergeable_state!=='clean')return null;
 const head=pr.head?.sha,base=pr.base?.sha;
 const o=await observeMergeInventory({prNumber,baseSha:base,headSha:head,read});
 if(!o.ok)return null;
 const files=await read('/pulls/'+prNumber+'/files?per_page=100');
 if(!Array.isArray(files)||files.length!==pr.changed_files)return null;
 if(classifyMergeInventoryEvidence({pr,observation:o,filesData:{complete:true,files}}).status!=='observed-routine-paths')return null;
 const risk=classifyAdaptiveRisk({files,filesComplete:true});
 if(!risk.complete||risk.tier>policy.maxRiskTier)return null;
 const inventory=await read('/commits/'+head+'/check-runs?filter=all&per_page=100');
 const prefix='/repos/'+REPO;
 if(!await verifiedCouncilCheckInventory(inventory,head,path=>{
  if(!path.startsWith(prefix+'/'))throw Error('unexpected-read');
  return read(path.slice(prefix.length));
 }))return null;
 const candidates=inventory.check_runs.filter(c=>c.name==='ultron/council-7of7');
 if(!candidates.length||candidates.some(c=>c.app?.id!==GATE||c.app?.slug!=='ultron-council-gate'||
  c.head_sha!==head||!Number.isSafeInteger(c.id)||c.id<1||!Number.isFinite(Date.parse(c.started_at))))return null;
 candidates.sort((a,b)=>Date.parse(a.started_at)-Date.parse(b.started_at));
 if(candidates.some((c,i)=>i>0&&(!Number.isFinite(Date.parse(candidates[i-1].completed_at))||
  Date.parse(candidates[i-1].completed_at)>=Date.parse(c.started_at))))return null;
 const gate=candidates.at(-1),completed=Date.parse(gate.completed_at);
 const ci=selectCouncilCheckAttempts(inventory,head);
 // A skipped attempt newer than the selected successful execution is not
 // affirmative evidence. Never use an older green result to authorize it.
 if(inventory.check_runs.some(c=>c.conclusion==='skipped'&&ci.some(s=>s.name===c.name&&
   (!Number.isFinite(Date.parse(c.started_at))||Date.parse(c.started_at)>=Date.parse(s.startedAt)))))return null;
 if(!Number.isFinite(completed)||completed>Date.now()||Date.now()-completed>86400000||
   completed<Date.parse(gate.started_at)||ci.some(c=>Date.parse(c.completedAt)>completed))return null;
 const target={sourceSha:head,baseSha:base,prNumber};
 const verdict=await readAdaptiveCouncilDecision(gate,target)||await readAdaptiveCouncilOutageMerge(gate,target);
 if(!verdict||verdict.ownerExceptionUsed||verdict.riskTier!==risk.tier)return null;
 return {prNumber,head,base,digest:o.digest,tree:o.headTreeSha,gateId:gate.id};
}
const same=(a,b)=>a&&b&&Object.keys(a).every(k=>a[k]===b[k]);

async function reserve(db,p,e){
 const key=createHash('sha256').update(JSON.stringify([p.digest,e.prNumber,e.head,e.base,e.digest])).digest('hex');
 const id='merge-'+randomUUID();
 // One held lease per repo; UTC daily sequence uniqueness fences concurrent
 // processes and counts even ambiguous or aborted provider attempts.
 const result=await db.query(`WITH authority AS MATERIALIZED (
  SELECT a.activation_id,a.daily_merge_limit ${joins}
   WHERE a.activation_id=$1 AND a.policy_sha256=$2 AND ${liveScope}
   FOR SHARE OF a,k,p,c
 ), usage AS (
  SELECT coalesce(max(daily_sequence_no),0)+1 AS seq FROM merge_queue_leases
    WHERE repo=$3 AND attempt_date=(clock_timestamp() AT TIME ZONE 'UTC')::date
 )
 INSERT INTO merge_queue_leases(lease_id,repo,pr_number,head_sha,base_sha,activation_id,idempotency_key,
  daily_sequence_no,lease_expires_at,inventory_digest,head_tree_sha,gate_check_id,actor_app_id)
 SELECT $4,$3,$5,$6,$7,activation_id,$8,seq,clock_timestamp()+interval '5 minutes',$9,$10,$11,5633654
 FROM authority CROSS JOIN usage WHERE daily_merge_limit IS NULL OR seq<=daily_merge_limit
 ON CONFLICT DO NOTHING RETURNING lease_id`,[p.policy.policyId,p.digest,REPO,id,e.prNumber,e.head,e.base,key,e.digest,e.tree,e.gateId]);
 return responseRows(result)[0]?.lease_id||null;
}
async function abortBeforeDispatch(db,id){
 await db.query(`UPDATE merge_queue_leases SET status='aborted',released_at=clock_timestamp()
  WHERE lease_id=$1 AND status='held' AND dispatch_started_at IS NULL`,[id]);
}
async function markDispatch(db,id,p){
 const result=await db.query(`WITH authority AS MATERIALIZED (
  SELECT a.activation_id ${joins} WHERE a.activation_id=$2 AND a.policy_sha256=$3 AND ${liveScope}
   FOR SHARE OF a,k,p,c
 )
 UPDATE merge_queue_leases l SET dispatch_started_at=clock_timestamp()
 FROM authority WHERE l.lease_id=$1 AND l.activation_id=authority.activation_id
   AND l.status='held' AND l.dispatch_started_at IS NULL AND l.lease_expires_at>clock_timestamp()
 RETURNING l.lease_id`,[id,p.policy.policyId,p.digest]);
 return responseRows(result).length===1;
}
async function confirmMerge(db,id,e,read){
 const pr=await read('/pulls/'+e.prNumber);
 const sha=pr?.merge_commit_sha;
 if(pr?.number!==e.prNumber||pr.state!=='closed'||pr.merged!==true||pr.head?.sha!==e.head||
  pr.base?.repo?.id!==REPO_ID||pr.base.ref!=='main'||!SHA.test(sha||''))return null;
 const commit=await read('/git/commits/'+sha);
 if(commit?.sha!==sha||commit.parents?.length!==1||commit.parents[0].sha!==e.base||commit.tree?.sha!==e.tree)return null;
 const main=await read('/git/ref/heads/main');
 if(main?.ref!=='refs/heads/main'||main.object?.type!=='commit'||main.object.sha!==sha)return null;
 const r=await db.query(`UPDATE merge_queue_leases SET status='committed',released_at=clock_timestamp(),merge_commit_sha=$2
  WHERE lease_id=$1 AND status='held' AND dispatch_started_at IS NOT NULL RETURNING lease_id`,[id,sha]);
 return responseRows(r).length===1?sha:null;
}
// The caller supplies trusted repository-scoped GET, independently observed
// branch protection, and a non-bypass installation-authenticated squash wire.
// A provider error is ambiguous, not permission to repeat a side effect.
export async function executeRoutineStandingMerge({db,publicJwk,activationId,prNumber,read,readProtection,readActor,merge}={}){
 let id,dispatch=false;
 try{
  if(!Number.isSafeInteger(prNumber)||prNumber<1||typeof merge!=='function')return deny('invalid-target');
  let p=await readActive(db,publicJwk,activationId);
  if(!p)return deny('no-active-signed-policy');
  if(!hasStandingMergeProtection(await readProtection())||!validActor(await readActor()))return deny('native-protection-or-actor-unverified');
  const e=await candidate(read,prNumber,p.policy);
  if(!e)return deny('candidate-not-routine-and-current');
  id=await reserve(db,p,e);
  if(!id)return deny('lease-unavailable-or-explicit-cap-reached');
  const again=await readActive(db,publicJwk,activationId);
  if(!again||again.digest!==p.digest||!same(e,await candidate(read,prNumber,p.policy))||
   !hasStandingMergeProtection(await readProtection())||!validActor(await readActor())){
   await abortBeforeDispatch(db,id);return deny('evidence-or-authority-superseded');
  }
  dispatch=await markDispatch(db,id,p);
  if(!dispatch){await abortBeforeDispatch(db,id);return deny('dispatch-fence-denied');}
  try{await merge({prNumber,sha:e.head,merge_method:'squash'});}catch{/* readback only */}
  const sha=await confirmMerge(db,id,e,read);
  return sha?{ok:true,status:'committed',leaseId:id,mergeCommitSha:sha}:{ok:false,reason:'reconcile-required',leaseId:id};
 }catch{
  if(id&&!dispatch){try{await abortBeforeDispatch(db,id);}catch{/* durable record stays held */}}
  return id?{ok:false,reason:dispatch?'reconcile-required':'admission-unavailable',leaseId:id}:deny('admission-unavailable');
 }
}
// Read-only provider reconciliation of an already dispatched held intent.
// This may commit an observed receipt; it cannot dispatch or retry a merge.
export async function reconcileRoutineStandingMerge({db,leaseId,read}={}){
 try{
  const r=responseRows(await db.query(`SELECT * FROM merge_queue_leases WHERE lease_id=$1 AND repo=$2
    AND status='held' AND dispatch_started_at IS NOT NULL AND actor_app_id=5633654`,[leaseId,REPO]))[0];
  if(!r)return deny('no-dispatched-intent');
  const sha=await confirmMerge(db,leaseId,{prNumber:r.pr_number,base:r.base_sha,head:r.head_sha,tree:r.head_tree_sha},read);
  return sha?{ok:true,status:'committed',leaseId,mergeCommitSha:sha}:deny('reconcile-required');
 }catch{return deny('reconcile-required');}
}

/** Existing Coordinator App, no new installed grants. Separate one-repo tokens
 * for evidence reads and merge writes; a separately configured admin-read
 * credential reads protection only. None of these credentials leave the host. */
async function createRoutineStandingGitHubTransport({appPrivateKey, protectionReadToken, fetchImpl=globalThis.fetch}={}){
 if(typeof appPrivateKey!=='string'||!appPrivateKey||typeof protectionReadToken!=='string'||!protectionReadToken)throw Error('trusted-host-config-unavailable');
 const request=async(path,token,method='GET',body)=>{
  if(!path.startsWith('/')||path.startsWith('//'))throw Error('invalid-provider-path');
  const response=await fetchImpl('https://api.github.com'+path,{method,redirect:'error',signal:AbortSignal.timeout(20000),headers:{
   Accept:'application/vnd.github+json',Authorization:'Bearer '+token,'X-GitHub-Api-Version':'2022-11-28',
   ...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});
  if(!response.ok)throw Error('provider-http-'+response.status);
  return response.json();
 };
 const encode=v=>Buffer.from(JSON.stringify(v)).toString('base64url');
 const now=Math.floor(Date.now()/1000),unsigned=encode({alg:'RS256',typ:'JWT'})+'.'+encode({iat:now-30,exp:now+480,iss:String(DELEGATE)});
 const signer=createSign('RSA-SHA256');signer.update(unsigned);
 const jwt=unsigned+'.'+signer.sign(appPrivateKey,'base64url');
 const app=await request('/app',jwt);
 const root='/repos/'+REPO;
 const installation=await request(root+'/installation',jwt);
 if(app?.id!==DELEGATE||app.slug!=='ultron-coordinator'||installation?.app_id!==DELEGATE||
  !Number.isSafeInteger(installation.id)||installation.id<1||installation.suspended_at)throw Error('coordinator-identity-unverified');
 const mint=async permissions=>{
  const r=await request('/app/installations/'+installation.id+'/access_tokens',jwt,'POST',{repository_ids:[REPO_ID],permissions});
  if(typeof r?.token!=='string'||!r.token||Date.parse(r.expires_at)<=Date.now()+15000||
   Date.parse(r.expires_at)>Date.now()+3600000||Object.keys(r.permissions||{}).length!==Object.keys(permissions).length||
   Object.entries(permissions).some(([k,v])=>r.permissions[k]!==v))throw Error('token-scope-unverified');
  const scope=await request('/installation/repositories?per_page=100',r.token);
  if(scope?.total_count!==1||scope.repositories?.length!==1||scope.repositories[0].id!==REPO_ID||
    scope.repositories[0].full_name!==REPO)throw Error('token-repository-unverified');
  return r;
 };
 const evidence=await mint({metadata:'read',contents:'read',pull_requests:'read',checks:'read',actions:'read'});
 const writer=await mint({metadata:'read',contents:'write'});
 const read=path=>{
  if(!/^\/(?:pulls\/[1-9]\d*(?:\/files\?per_page=100)?|git\/(?:ref\/heads\/main|commits\/[a-f0-9]{40}|trees\/[a-f0-9]{40}\?recursive=1)|compare\/[a-f0-9]{40}\.\.\.[a-f0-9]{40}|commits\/[a-f0-9]{40}\/check-runs\?filter=all&per_page=100|actions\/runs\/[1-9]\d*(?:\/attempts\/[1-9]\d*\/jobs\?per_page=100)?)$/.test(path))throw Error('unadmitted-read');
  return request(root+path,evidence.token);
 };
 return Object.freeze({read,readProtection:()=>request(root+'/branches/main/protection',protectionReadToken),
  readActor:async()=>({source:'github-installation-token-readback',verified:true,appId:DELEGATE,repositoryId:REPO_ID,
   installationId:installation.id,permissions:{...writer.permissions},expiresAt:writer.expires_at}),
  merge:({prNumber,sha,merge_method})=>{
   if(!Number.isSafeInteger(prNumber)||prNumber<1||!SHA.test(sha||'')||merge_method!=='squash')throw Error('invalid-merge-wire');
   return request(root+'/pulls/'+prNumber+'/merge',writer.token,'PUT',{sha,merge_method});
  }});
}

export async function executeNativeRoutineStandingMerge({db,publicJwk,activationId,prNumber,appPrivateKey,protectionReadToken,fetchImpl}={}){
 try{
  if(!await readActive(db,publicJwk,activationId))return deny('no-active-signed-policy');
  const transport=await createRoutineStandingGitHubTransport({appPrivateKey,protectionReadToken,fetchImpl});
  return executeRoutineStandingMerge({db,publicJwk,activationId,prNumber,...transport});
 }catch{return deny('native-transport-unavailable');}
}
