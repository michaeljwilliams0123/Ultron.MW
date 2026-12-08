/**
 * Private PostgreSQL admission adapters for the fixed #629 sandbox.
 * A trusted WebAuthn verifier must already have verified the exact challenge.
 * Never use these as an assertion verifier or expose database credentials.
 * Requires migration 0060. No activation, credential minting, or retry.
 */
import {validateAdminSandboxPlan} from './admin-executor.mjs';

const REPO='michaeljwilliams0123/Ultron.MW-Admin-Sandbox';
const OP='repository.settings.update';
export const ADMIN_SANDBOX_POLICY_SHA='b0142d77afb574aa567c885d973341f5ab34d146897f9b4bf25dcbf837bc8134';
const resource=d=>'ultron:github:'+REPO+':sha256:'+d;
const KEY=/^admin:[a-z0-9][a-z0-9-]{7,90}$/;
const SHA=/^[a-f0-9]{64}$/;
const LIVE=`FROM brain_admin_passkey_stepup_challenges ch
 JOIN brain_authority_grants g ON g.grant_id=ch.owner_grant_id
 JOIN brain_owner_passkeys k ON k.credential_id=ch.credential_id
 JOIN brain_admin_passkey_capabilities cap ON cap.credential_id=k.credential_id
 JOIN brain_owner_autonomy_profile a ON a.id=1
 JOIN brain_runtime_control c ON c.id=1`;
const CURRENT=`g.objective_id=$1 AND ch.resource=$2 AND ch.policy_sha=$3
 AND ch.operation='repository.settings.update'
 AND g.actor=ch.actor AND g.operation=ch.operation AND g.resource=ch.resource
 AND g.policy_sha=ch.policy_sha AND g.expires_at>clock_timestamp()
 AND ch.verified_at IS NOT NULL AND ch.expires_at>clock_timestamp()
 AND k.revoked_at IS NULL AND cap.allow_admin_executor AND cap.approved_until>clock_timestamp()
 AND a.owner='michaeljwilliams0123' AND a.preset='release' AND a.max_paid_cents=0
 AND ch.profile_version=a.version AND ch.stop_version=c.version AND NOT c.paused`;
function intent(record){
 if(record?.schema!=='ultron.admin.attempt.v1'||record.repository!==REPO||record.operation!==OP||
  !KEY.test(record.idempotencyKey||'')||!SHA.test(record.planDigest||'')||
  typeof record.grantId!=='string'||record.grantId.length<6||record.grantId.length>256||
  !Number.isSafeInteger(record.installationId)||record.installationId<1||
  typeof record.precondition?.value!=='boolean'||Object.keys(record.precondition).length!==1)
  throw Error('Admin sandbox attempt invalid');
 return [record.idempotencyKey,record.planDigest,record.grantId,record.installationId,record.precondition.value];
}
export function createPostgresAdminSandboxAdmission({db,clock=()=>new Date().toISOString(),executorIdentity}={}){
 if(typeof db?.query!=='function'||typeof clock!=='function')throw Error('Admin sandbox PostgreSQL required');
 const rows=async(sql,args=[])=>{
  let result;
  try{result=await db.query(sql,args);}catch{throw Error('Admin sandbox database outcome unavailable');}
  if(!Array.isArray(result?.rows))throw Error('Admin sandbox database readback unavailable');
  return result.rows;
 };
 const verify=async(plan,digest)=>{
  const validation=validateAdminSandboxPlan(plan,clock());
  if(validation.planDigest!==digest)throw Error('Admin sandbox plan digest mismatch');
  const found=await rows(`SELECT g.grant_id AS "grantId",
   LEAST(g.expires_at,ch.expires_at,cap.approved_until) AS "expiresAt"
   ${LIVE} WHERE ${CURRENT} AND ch.consumed_at IS NULL`,
   [plan.idempotencyKey,resource(digest),ADMIN_SANDBOX_POLICY_SHA]);
  if(found.length!==1||typeof found[0].grantId!=='string')
   throw Error('Admin sandbox verified owner step-up unavailable or ambiguous');
  const expiry=new Date(found[0].expiresAt);
  if(!Number.isFinite(expiry.getTime())||expiry.getTime()<=Date.parse(clock()))
   throw Error('Admin sandbox step-up expired');
  return Object.freeze({verified:true,source:'owner-step-up-authorization',
   actor:'michaeljwilliams0123',planDigest:digest,grantId:found[0].grantId,expiresAt:expiry.toISOString()});
 };
 const reserve=async(record)=>{
  const args=intent(record);
  if(record.state!=='reserved')throw Error('Admin sandbox reservation invalid');
  const found=await rows('SELECT brain_reserve_admin_sandbox($1,$2,$3,$4,$5) AS key',args);
  if(found.length!==1||(found[0].key!==null&&found[0].key!==args[0]))
   throw Error('Admin sandbox reservation outcome unknown');
  return Object.freeze({created:found[0].key===args[0]});
 };
 // Claim dispatch exactly once while rechecking the consumed approval and policy.
 // An ambiguous commit or competing claim must hold the slot, never permit replay.
 const assertDispatch=async(record)=>{
  const args=intent(record);
  // Only trusted server composition may supply a verified workflow identity.
  // This candidate remains private; no HTTP caller can select it.
  if(executorIdentity!==undefined){
   const x=executorIdentity;
   if(x?.schema!=='ultron.admin-sandbox-executor-identity.v1'||x.authorizesExecution!==false||
    x.providerWrites!==0||!(/^[a-f0-9]{40}$/).test(x.sha||'')||!SHA.test(x.tokenIdDigest||'')||
    !Number.isSafeInteger(x.workflowRunId)||x.workflowRunId<1||x.workflowAttempt!==1||
    !Number.isSafeInteger(x.expiresAt)||x.expiresAt*1000<=Date.parse(clock()))
    throw Error('Admin sandbox executor identity invalid');
   const bound=await rows('SELECT brain_claim_bound_admin_sandbox_dispatch($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) AS key',
    [...args,x.sha,x.workflowRunId,x.workflowAttempt,x.tokenIdDigest,x.expiresAt]);
   if(bound.length!==1||bound[0].key!==args[0])throw Error('Admin sandbox dispatch authority lost');
   return;
  }
  const found=await rows(`UPDATE brain_admin_sandbox_attempts t SET dispatch_claimed_at=clock_timestamp()
   ${LIVE} WHERE ${CURRENT} AND ch.consumed_at IS NOT NULL AND t.state='reserved'
   AND t.dispatch_claimed_at IS NULL AND t.grant_id=g.grant_id
   AND t.idempotency_key=$1 AND t.plan_digest=$4 AND t.grant_id=$5
   AND t.installation_id=$6 AND t.expected_value=$7
   RETURNING t.idempotency_key AS key`,
   [args[0],resource(args[1]),ADMIN_SANDBOX_POLICY_SHA,...args.slice(1)]);
  if(found.length!==1||found[0].key!==args[0])throw Error('Admin sandbox dispatch authority lost');
 };
 const mark=async(record)=>{
  const args=intent(record);
  if(!['verified','reconcile-required','aborted-before-dispatch'].includes(record.state)||
   (record.state==='aborted-before-dispatch'&&record.dispatchStatus!==undefined)||
   (record.dispatchStatus!==undefined&&(!Number.isInteger(record.dispatchStatus)||record.dispatchStatus<200||record.dispatchStatus>599))||
   (record.state==='verified'&&!(record.dispatchStatus>=200&&record.dispatchStatus<300)))
   throw Error('Admin sandbox receipt invalid');
  const found=await rows(`UPDATE brain_admin_sandbox_attempts
   SET state=$6,dispatch_status=$7,finished_at=clock_timestamp()
   WHERE idempotency_key=$1 AND plan_digest=$2 AND grant_id=$3
    AND installation_id=$4 AND expected_value=$5 AND state='reserved'
   RETURNING idempotency_key AS key`,[...args,record.state,record.dispatchStatus??null]);
  if(found.length!==1||found[0].key!==args[0])throw Error('Admin sandbox receipt unavailable');
 };
 const reconcile=async(record)=>{
  if(record?.schema!=='ultron.admin.reconcile.v1'||
   !KEY.test(record.idempotencyKey||'')||!SHA.test(record.planDigest||'')||
   typeof record.grantId!=='string'||record.grantId.length<6||record.grantId.length>256||
   !Number.isSafeInteger(record.installationId)||record.installationId<1||
   typeof record.expectedValue!=='boolean'||typeof record.observedValue!=='boolean'||
   record.targetValue!==!record.expectedValue||!SHA.test(record.evidenceDigest||'')||
   typeof record.observedAt!=='string')
   throw Error('Admin sandbox reconciliation record invalid');
  const nowMs=Date.parse(clock()),obsMs=Date.parse(record.observedAt);
  if(!Number.isFinite(nowMs)||!Number.isFinite(obsMs)||obsMs>nowMs+5000||nowMs-obsMs>60*1000)
   throw Error('Admin sandbox reconciliation evidence stale or invalid');
  const reconciliationId='reconcile:'+crypto.randomUUID();
  const found=await rows('SELECT brain_reconcile_admin_sandbox($1,$2,$3,$4,$5,$6,$7,$8,$9) AS outcome',
   [reconciliationId,record.idempotencyKey,record.planDigest,record.grantId,record.installationId,
    record.expectedValue,record.observedValue,record.evidenceDigest,record.observedAt]);
  const outcome=found[0]?.outcome;
  if(found.length!==1||!['reconciled-verified','held-negative-readback','held-unattributed-readback'].includes(outcome))
   throw Error('Admin sandbox reconciliation unavailable or already resolved');
  return Object.freeze({outcome,reconciliationId,evidenceDigest:record.evidenceDigest});
 };
 const readControl=async()=>{
  const found=await rows('SELECT paused FROM brain_runtime_control WHERE id=1');
  if(found.length!==1||typeof found[0].paused!=='boolean')throw Error('Admin sandbox stop state unavailable');
  // Credential revocation and grant expiry are checked by verify/dispatch.
  return {paused:found[0].paused,revoked:false};
 };
 return Object.freeze({authority:Object.freeze({verify}),ledger:Object.freeze({reserve,assertDispatch,mark,reconcile}),
  control:Object.freeze({read:readControl})});
}
