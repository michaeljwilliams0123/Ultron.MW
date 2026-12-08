import {verifyOwnerPasskeyAssertion} from './webauthn-owner.js';
import {verifyDelegatedGrant} from './security-adjudicator.js';

const OWNER='michaeljwilliams0123';
const REPO=OWNER+'/Ultron.MW-Admin-Sandbox';
export const ORIGIN='https://ultron-mw-cloud.hatchable.site';
const RP='ultron-mw-cloud.hatchable.site';
const POLICY='b0142d77afb574aa567c885d973341f5ab34d146897f9b4bf25dcbf837bc8134';
const OP='repository.settings.update';
const hold=reason=>({ok:false,status:'held',reason});
const uncertain=()=>({ok:false,status:'reconcile-required',reason:'step-up-database-outcome-unavailable'});
const exact=(o,keys)=>o!==null&&typeof o==='object'&&!Array.isArray(o)&&
 Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
const encoded=(s,min,max)=>typeof s==='string'&&s.length>=min&&s.length<=max&&/^[A-Za-z0-9_-]+$/.test(s);
const grantValid=s=>typeof s==='string'&&/^[A-Za-z0-9_-]{6,256}$/.test(s);

export async function validateAdminSandboxPlanBinding(plan,{historical=false}={}){
 const now=Date.now();
 const expires=typeof plan?.expiresAt==='string'?Date.parse(plan.expiresAt):NaN;
 if(!exact(plan,['schema','owner','repository','operation','params','expected','idempotencyKey','expiresAt','maxCostCents'])||
  plan.schema!=='ultron.admin.plan.v1'||plan.owner!==OWNER||plan.repository!==REPO||plan.operation!==OP||
  plan.maxCostCents!==0||!Number.isFinite(expires)||(!historical&&!(expires>now&&expires<=now+600000))||
  typeof plan.idempotencyKey!=='string'||!/^admin:[a-z0-9][a-z0-9-]{7,90}$/.test(plan.idempotencyKey)||
  !exact(plan.params,['setting','value'])||plan.params.setting!=='delete_branch_on_merge'||
  typeof plan.params.value!=='boolean'||!exact(plan.expected,['value'])||plan.expected.value!==!plan.params.value)return null;
 // Preserve the executor's exact serialized-plan digest; no fuzzy equivalence.
 const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(plan)));
 const digest=Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
 return {digest,resource:'ultron:github:'+REPO+':sha256:'+digest,expiresAt:new Date(expires).toISOString()};
}

const JOIN=`JOIN brain_owner_passkeys k ON k.credential_id=$2
 JOIN brain_admin_passkey_capabilities cap ON cap.credential_id=k.credential_id
 JOIN brain_owner_autonomy_profile a ON a.id=1
 JOIN brain_runtime_control c ON c.id=1`;
const ELIGIBLE=`g.grant_id=$1 AND g.actor='mcp:ultron' AND g.objective_id=$3
 AND g.resource=$4 AND g.policy_sha=$5 AND g.operation='repository.settings.update'
 AND g.expires_at>clock_timestamp() AND k.revoked_at IS NULL
 AND cap.allow_admin_executor AND cap.approved_until>clock_timestamp()
 AND a.owner='michaeljwilliams0123' AND a.preset='release' AND a.max_paid_cents=0 AND NOT c.paused`;
const BEGIN=`WITH eligible AS MATERIALIZED (
 SELECT g.grant_id,k.credential_id,a.version AS profile_version,c.version AS stop_version,
 LEAST(g.expires_at,cap.approved_until,$8::timestamptz,statement_timestamp()+interval '2 minutes') AS expires_at
 FROM brain_authority_grants g ${JOIN} WHERE ${ELIGIBLE} FOR SHARE OF g,k,cap,a,c
) INSERT INTO brain_admin_passkey_stepup_challenges
 (challenge_id,challenge,credential_id,owner_grant_id,actor,operation,resource,policy_sha,
 profile_version,stop_version,expires_at)
 SELECT $6,$7,credential_id,grant_id,'mcp:ultron','repository.settings.update',$4,$5,
 profile_version,stop_version,expires_at FROM eligible WHERE expires_at>clock_timestamp()
 ON CONFLICT DO NOTHING RETURNING challenge_id,expires_at`;
// Only an independently signed exact-plan grant can enter this preparation path.
 // Grant and unverified challenge are committed together. The signed stop/profile
 // versions remain bound to the challenge, not merely to its later submission.
const BEGIN_SIGNED=`WITH eligible AS MATERIALIZED (
 SELECT k.credential_id,a.version AS profile_version,c.version AS stop_version,
 LEAST(cap.approved_until,$8::timestamptz,$11::timestamptz,statement_timestamp()+interval '2 minutes') AS expires_at
 FROM brain_owner_passkeys k
 JOIN brain_admin_passkey_capabilities cap ON cap.credential_id=k.credential_id
 JOIN brain_owner_autonomy_profile a ON a.id=1 JOIN brain_runtime_control c ON c.id=1
 WHERE k.credential_id=$2 AND k.revoked_at IS NULL AND cap.allow_admin_executor
 AND cap.approved_until>clock_timestamp() AND a.owner='michaeljwilliams0123'
 AND a.preset='release' AND a.max_paid_cents=0 AND NOT c.paused
 AND a.version=$9 AND c.version=$10 AND $11::timestamptz>clock_timestamp()
 FOR SHARE OF k,cap,a,c
), admitted AS (
 INSERT INTO brain_authority_grants(grant_id,objective_id,actor,operation,resource,policy_sha,expires_at)
 SELECT $1,$3,'mcp:ultron','repository.settings.update',$4,$5,expires_at
 FROM eligible WHERE expires_at>clock_timestamp()
 ON CONFLICT(grant_id) DO NOTHING RETURNING grant_id,expires_at
) INSERT INTO brain_admin_passkey_stepup_challenges
 (challenge_id,challenge,credential_id,owner_grant_id,actor,operation,resource,policy_sha,profile_version,stop_version,expires_at)
 SELECT $6,$7,e.credential_id,g.grant_id,'mcp:ultron','repository.settings.update',$4,$5,
 e.profile_version,e.stop_version,g.expires_at FROM eligible e JOIN admitted g ON true
 RETURNING challenge_id,expires_at`;
const MATCH=`ch.challenge_id=$6 AND ch.credential_id=$2 AND ch.actor=g.actor
 AND ch.operation=g.operation AND ch.resource=$4 AND ch.policy_sha=$5
 AND ch.verified_at IS NULL AND ch.consumed_at IS NULL AND ch.expires_at>clock_timestamp()
 AND ch.profile_version=a.version AND ch.stop_version=c.version`;
const SOURCE=`FROM brain_admin_passkey_stepup_challenges ch
 JOIN brain_authority_grants g ON g.grant_id=ch.owner_grant_id ${JOIN}
 WHERE ${ELIGIBLE} AND ${MATCH}`;
const READ=`SELECT ch.challenge,k.public_key_spki ${SOURCE}`;
// Historical observation only. Never use this response as an execution grant.
const STATUS=`SELECT ch.verified_at IS NOT NULL AS proof_verified,
 ch.consumed_at IS NOT NULL AS proof_consumed,
 ch.expires_at<=clock_timestamp() AS expired,
 t.state,t.dispatch_status
 FROM brain_admin_passkey_stepup_challenges ch
 JOIN brain_authority_grants g ON g.grant_id=ch.owner_grant_id
 LEFT JOIN brain_admin_sandbox_attempts t ON t.grant_id=g.grant_id
  AND t.idempotency_key=g.objective_id AND t.plan_digest=$7
 WHERE g.grant_id=$1 AND ch.credential_id=$2 AND g.objective_id=$3
  AND g.resource=$4 AND ch.resource=$4 AND g.policy_sha=$5 AND ch.policy_sha=$5
  AND g.operation='repository.settings.update' AND ch.operation=g.operation
  AND g.actor='mcp:ultron' AND ch.actor=g.actor AND ch.challenge_id=$6`;

const CLAIM=`WITH matched AS MATERIALIZED (
 SELECT ch.challenge_id,k.credential_id ${SOURCE}
 AND ch.challenge=$7 AND k.public_key_spki=$9
 FOR UPDATE OF ch FOR SHARE OF g,cap,a,c
), counter AS (
 UPDATE brain_owner_passkeys k SET sign_count=$8,last_used_at=clock_timestamp()
 FROM matched m WHERE k.credential_id=m.credential_id AND k.revoked_at IS NULL
 AND k.public_key_spki=$9 AND ((k.sign_count=0 AND $8=0) OR $8>k.sign_count)
 RETURNING m.challenge_id
) UPDATE brain_admin_passkey_stepup_challenges ch SET verified_at=clock_timestamp()
 FROM counter WHERE ch.challenge_id=counter.challenge_id
 AND ch.verified_at IS NULL AND ch.consumed_at IS NULL RETURNING ch.challenge_id`;

export async function handleAdminSandboxPasskey({db,body,publicJwk}){
 try{
  const historical=body?.mode==='status';
  const b=await validateAdminSandboxPlanBinding(body?.plan,{historical});
  if(!b||!encoded(body.credentialId,16,1024))return hold('step-up-request-invalid');
  if(body.mode==='prepare-signed'&&exact(body,['mode','plan','credentialId','envelope'])&&exact(body.envelope,['payload','signature'])){
   let grant;
   try{grant=await verifyDelegatedGrant({envelope:body.envelope,publicJwk,allowAdminSandbox:true,
    request:{actor:'mcp:ultron',objectiveId:body.plan.idempotencyKey,operation:OP,resource:b.resource,administrativeChange:true}});}
   catch{return hold('signed-grant-invalid');}
   if(!grantValid(grant.grantId))return hold('signed-grant-invalid');
   const challengeId='admin-stepup-'+crypto.randomUUID();
   const challenge=btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))))
    .replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
   const r=await db.query(BEGIN_SIGNED,[grant.grantId,body.credentialId,body.plan.idempotencyKey,b.resource,POLICY,
    challengeId,challenge,b.expiresAt,grant.profileVersion,grant.stopVersion,grant.expiresAt]);
   if(r.rows?.length!==1)return hold('signed-grant-ineligible-or-used');
   return {ok:true,status:'prepared',grantId:grant.grantId,challengeId,challenge,credentialId:body.credentialId,rpId:RP,
    userVerification:'required',expiresAt:new Date(r.rows[0].expires_at).toISOString(),planDigest:b.digest,providerWrites:0};
  }
  if(!grantValid(body.grantId))return hold('step-up-request-invalid');
  const args=[body.grantId,body.credentialId,body.plan.idempotencyKey,b.resource,POLICY];
  if(historical){
   if(!exact(body,['mode','plan','grantId','credentialId','challengeId'])||
    typeof body.challengeId!=='string'||!/^admin-stepup-[0-9a-f-]{36}$/.test(body.challengeId))return hold('step-up-request-invalid');
   const r=await db.query(STATUS,[...args,body.challengeId,b.digest]);
   if(r.rows?.length!==1)return hold('step-up-status-unavailable');
   const row=r.rows[0],state=row.state??'not-recorded';
   if(typeof row.proof_verified!=='boolean'||typeof row.proof_consumed!=='boolean'||typeof row.expired!=='boolean'||
    !['not-recorded','reserved','verified','reconcile-required','reconciled-verified','aborted-before-dispatch'].includes(state)||
    (row.proof_consumed&&!row.proof_verified)||
    (state!=='not-recorded'&&!row.proof_consumed))return uncertain();
   return {ok:true,status:row.proof_verified?'observed':'prepared',grantId:body.grantId,
    challengeId:body.challengeId,planDigest:b.digest,proofVerified:row.proof_verified,
    proofConsumed:row.proof_consumed,expired:row.expired,executionState:state,
    dispatchStatus:row.dispatch_status??null,providerWrites:0,authorizesExecution:false};
  }
  if(body.mode==='prepare'&&exact(body,['mode','plan','grantId','credentialId'])){
   const challengeId='admin-stepup-'+crypto.randomUUID();
   const challenge=btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))))
    .replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
   const r=await db.query(BEGIN,[...args,challengeId,challenge,b.expiresAt]);
   if(r.rows?.length!==1)return hold('step-up-grant-ineligible-or-used');
   return {ok:true,status:'prepared',challengeId,challenge,credentialId:body.credentialId,rpId:RP,
    userVerification:'required',expiresAt:new Date(r.rows[0].expires_at).toISOString(),planDigest:b.digest,providerWrites:0};
  }
  if(body.mode!=='submit'||!exact(body,['mode','plan','grantId','credentialId','proof'])||
   !exact(body.proof,['challengeId','authenticatorData','clientDataJSON','signature'])||
   typeof body.proof.challengeId!=='string'||!/^admin-stepup-[0-9a-f-]{36}$/.test(body.proof.challengeId))return hold('step-up-request-invalid');
  const {challengeId,authenticatorData,clientDataJSON,signature}=body.proof;
  const r=await db.query(READ,[...args,challengeId]);
  if(r.rows?.length!==1)return hold('step-up-challenge-ineligible-or-used');
  const row=r.rows[0];
  let proof;
  try{
   proof=await verifyOwnerPasskeyAssertion({credentialId:body.credentialId,expectedCredentialId:body.credentialId,
    publicKeySpki:row.public_key_spki,challenge:row.challenge,authenticatorData,clientDataJSON,signature});
  }catch{return hold('step-up-signature-invalid');}
  const claimed=await db.query(CLAIM,[...args,challengeId,row.challenge,proof.signCount,row.public_key_spki]);
  if(claimed.rows?.length!==1)return hold('step-up-claim-ineligible-or-used');
  return {ok:true,status:'verified',challengeId,planDigest:b.digest,providerWrites:0};
 }catch{return uncertain();}
}
