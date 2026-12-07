import {createHash} from 'node:crypto';
import {verifyOwnerPasskeyAssertion} from 'lib/webauthn-owner.js';
import {validatePreparedBranchCanary,branchGrantRequest} from 'lib/github-branch-canary.js';

// Source-only, narrow branch reservation primitive. Not exposed by any API.
// Registered WebAuthn credentials authorize only the canonical branch plan.
// Dispatch integration and credential-specific write fencing are separate gates.
const POLICY=createHash('sha256').update('ultron.412.owner-signed-hatchable-branch-canary.v1').digest('hex');
const GRANT=/^passkey-[A-Za-z0-9-]{16,96}$/;
const B64=/^[A-Za-z0-9_-]{16,8192}$/;
const HELD=reason=>({ok:false,status:'held',reason});
const b64=bytes=>btoa(String.fromCharCode(...bytes)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
const resource=p=>branchGrantRequest(p).resource;
const objective=p=>branchGrantRequest(p).objectiveId;
const asIso=d=>d instanceof Date?d.toISOString():new Date(d).toISOString();
function prepared(value){try{return validatePreparedBranchCanary(value);}catch{return null;}}
function validProof(p){return p&&typeof p==='object'&&!Array.isArray(p)&&
 Object.keys(p).sort().join(',')==='authenticatorData,clientDataJSON,credentialId,grantId,signature'&&
 GRANT.test(p.grantId||'')&&['authenticatorData','clientDataJSON','credentialId','signature']
 .every(k=>typeof p[k]==='string'&&B64.test(p[k]));}
const PREPARE=[
 "WITH policy AS MATERIALIZED (",
 " SELECT a.version AS profile_version,c.version AS stop_version",
 " FROM brain_owner_autonomy_profile a JOIN brain_runtime_control c ON c.id=1",
 " WHERE a.id=1 AND a.owner='michaeljwilliams0123' AND a.preset IN ('build','release')",
 " AND a.version=$7 AND c.version=$8 AND NOT c.paused AND a.max_paid_cents=0",
 " AND jsonb_exists(a.allowed_operations,'repair.branch.create') FOR SHARE",
 "), credential AS MATERIALIZED (",
 " SELECT credential_id FROM brain_owner_passkeys",
 " WHERE credential_id=$6 AND revoked_at IS NULL",
 "), saved AS (",
 " INSERT INTO brain_owner_passkey_challenges(grant_id,challenge,credential_id,",
 " actor,objective_id,operation,resource,policy_sha,administrative_change,",
 " profile_version,stop_version,expires_at)",
 " SELECT $1,$2,credential.credential_id,'mcp:ultron',$3,'repair.branch.create',$4,$5,FALSE,",
 " policy.profile_version,policy.stop_version,now()+interval '5 minutes'",
 " FROM (TABLE policy) AS policy CROSS JOIN (TABLE credential) AS credential RETURNING grant_id,expires_at",
 ") SELECT grant_id,expires_at AS \"expiresAt\" FROM (TABLE saved) AS saved"
].join('\n');
const READ=[
 'SELECT c.grant_id AS "grantId",c.challenge,c.credential_id AS "credentialId",',
 ' c.actor,c.objective_id AS "objectiveId",c.operation,c.resource,',
 ' c.policy_sha AS "policySha",c.administrative_change AS "administrativeChange",',
 ' c.profile_version AS "profileVersion",c.stop_version AS "stopVersion",',
 ' c.expires_at AS "expiresAt",c.created_at AS "createdAt",c.used_at AS "usedAt",',
 ' k.public_key_spki AS "publicKeySpki",k.sign_count AS "signCount",',
 ' k.revoked_at AS "revokedAt"',
 ' FROM brain_owner_passkey_challenges c',
 ' JOIN brain_owner_passkeys k ON k.credential_id=c.credential_id WHERE c.grant_id=$1'
].join('\n');
const CLAIM=[
 "WITH policy AS MATERIALIZED (",
 " SELECT 1 FROM brain_owner_autonomy_profile a JOIN brain_runtime_control c ON c.id=1",
 " WHERE a.id=1 AND a.owner='michaeljwilliams0123' AND a.preset IN ('build','release')",
 " AND a.version=$7 AND c.version=$8 AND NOT c.paused AND a.max_paid_cents=0",
 " AND jsonb_exists(a.allowed_operations,'repair.branch.create') FOR SHARE",
 "), existing AS MATERIALIZED (",
 " SELECT idempotency_key FROM github_idempotent_executions WHERE idempotency_key=$1",
 " OR (repository='michaeljwilliams0123/Ultron.MW' AND target_branch=$10)",
 " UNION ALL SELECT idempotency_key FROM github_pr_comment_executions WHERE idempotency_key=$1",
 "), claimed AS (",
 " UPDATE brain_owner_passkey_challenges ch SET used_at=now()",
 " WHERE ch.grant_id=$2 AND ch.credential_id=$3 AND ch.challenge=$4",
 " AND ch.actor='mcp:ultron' AND ch.objective_id=$1",
 " AND ch.operation='repair.branch.create' AND ch.resource=$5 AND ch.policy_sha=$6",
 " AND NOT ch.administrative_change AND ch.profile_version=$7 AND ch.stop_version=$8",
 " AND ch.used_at IS NULL AND ch.expires_at>clock_timestamp()",
 " AND EXISTS(SELECT 1 FROM (TABLE policy) AS policy) AND NOT EXISTS(SELECT 1 FROM (TABLE existing) AS existing)",
 " RETURNING ch.credential_id,ch.created_at,ch.expires_at",
 "), counter AS (",
 " UPDATE brain_owner_passkeys k SET sign_count=$9,last_used_at=now()",
 " FROM (TABLE claimed) AS claimed WHERE k.credential_id=claimed.credential_id AND k.revoked_at IS NULL",
 " AND ((k.sign_count=0 AND $9=0) OR $9>k.sign_count)",
 " RETURNING k.credential_id",
 "), nonce AS (",
 " INSERT INTO brain_github_approval_nonces(nonce,operation,target_resource,approval_timestamp,expires_at)",
 " SELECT $2,'repair.branch.create',$5,claimed.created_at,claimed.expires_at",
 " FROM (TABLE claimed) AS claimed WHERE EXISTS(SELECT 1 FROM (TABLE counter) AS counter)",
 " ON CONFLICT(nonce) DO NOTHING RETURNING nonce",
 "), admitted AS (",
 " INSERT INTO brain_authority_grants(grant_id,objective_id,actor,operation,resource,policy_sha,expires_at)",
 " SELECT nonce.nonce,$1,'worker:builder','repair.branch.create',$5,$6,claimed.expires_at",
 " FROM (TABLE nonce) AS nonce CROSS JOIN (TABLE claimed) AS claimed ON CONFLICT(grant_id) DO NOTHING RETURNING grant_id",
 "), execution AS (",
 " INSERT INTO github_idempotent_executions(idempotency_key,operation_digest,repository,",
 " target_branch,grant_id,persona_role,state)",
 " SELECT $1,$11,'michaeljwilliams0123/Ultron.MW',$10,admitted.grant_id,'builder','reserved'",
 " FROM (TABLE admitted) AS admitted RETURNING idempotency_key,state",
 "), receipt AS (",
 " INSERT INTO brain_events(event_type,details)",
 " SELECT 'github-branch-canary-reserved',jsonb_build_object('grantId',$2::text,",
 " 'idempotencyKey',$1::text,'operationDigest',$11::text,",
 " 'branch',$10::text,'authority','owner-webauthn',",
 " 'profileVersion',$7::bigint,'stopVersion',$8::bigint)",
 " FROM (TABLE execution) AS execution RETURNING id",
 ") SELECT 'reserved' AS outcome FROM (TABLE execution) AS execution JOIN (TABLE receipt) AS receipt ON true",
 " UNION ALL SELECT 'existing' AS outcome FROM (TABLE existing) AS existing",
 " WHERE NOT EXISTS(SELECT 1 FROM (TABLE execution) AS execution)",
 " UNION ALL SELECT 'denied' AS outcome",
 " WHERE NOT EXISTS(SELECT 1 FROM (TABLE execution) AS execution) AND NOT EXISTS(SELECT 1 FROM (TABLE existing) AS existing)"
].join('\n');
export async function beginBranchPasskeyChallenge({
 db,prepared:raw,credentialId,expectedProfileVersion,expectedStopVersion
}={}){
 const p=prepared(raw);
 if(!p||typeof db?.query!=='function'||typeof credentialId!=='string'||
  !B64.test(credentialId)||credentialId.length>1024||
  !Number.isSafeInteger(expectedProfileVersion)||expectedProfileVersion<1||
  !Number.isSafeInteger(expectedStopVersion)||expectedStopVersion<1)
  return HELD('invalid-passkey-preparation');
 const grantId='passkey-'+crypto.randomUUID();
 const challenge=b64(crypto.getRandomValues(new Uint8Array(32)));
 try{
  const result=await db.query(PREPARE,[grantId,challenge,objective(p),
   resource(p),POLICY,credentialId,expectedProfileVersion,expectedStopVersion]);
  if(result.rows?.length!==1)return HELD('passkey-owner-profile-or-credential-denied');
  return {ok:true,status:'prepared',grantId,challenge,credentialId,
   rpId:'ultron-mw-cloud.hatchable.site',expiresAt:asIso(result.rows[0].expiresAt),
   timeoutMs:120000};
 }catch{return HELD('passkey-challenge-unavailable');}
}
export async function verifyAndReserveBranchPasskey({db,prepared:raw,proof}={}){
 const p=prepared(raw);
 if(!p||!validProof(proof)||typeof db?.query!=='function')
  return HELD('invalid-passkey-proof');
 let row;
 try{const result=await db.query(READ,[proof.grantId]);
  row=result.rows?.length===1?result.rows[0]:null;
 }catch{return HELD('passkey-readback-unavailable');}
 if(!row||row.usedAt||row.revokedAt||!Number.isFinite(Date.parse(row.expiresAt))||Date.parse(row.expiresAt)<=Date.now()||
  row.grantId!==proof.grantId||row.credentialId!==proof.credentialId||
  row.actor!=='mcp:ultron'||row.objectiveId!==objective(p)||
  row.operation!=='repair.branch.create'||row.resource!==resource(p)||
  row.policySha!==POLICY||row.administrativeChange!==false||
  !Number.isSafeInteger(Number(row.profileVersion))||
  !Number.isSafeInteger(Number(row.stopVersion))||Number(row.profileVersion)<1||Number(row.stopVersion)<1)
  return HELD('passkey-challenge-stale-or-mismatched');
 let signature;
 try{signature=await verifyOwnerPasskeyAssertion({
  credentialId:proof.credentialId,expectedCredentialId:row.credentialId,
  publicKeySpki:row.publicKeySpki,challenge:row.challenge,
  authenticatorData:proof.authenticatorData,
  clientDataJSON:proof.clientDataJSON,signature:proof.signature
 });}catch{return HELD('passkey-signature-invalid');}
 const signCount=signature.signCount;
 if((signCount===0&&Number(row.signCount)!==0)||
  (signCount!==0&&signCount<=Number(row.signCount)))
  return HELD('passkey-counter-replayed');
 const digest=p.planSha256;
 try{
  const result=await db.query(CLAIM,[objective(p),proof.grantId,proof.credentialId,
   row.challenge,resource(p),POLICY,row.profileVersion,row.stopVersion,signCount,
   p.branch,digest]);
  if(result.rows?.length!==1)return HELD('passkey-reservation-unavailable');
  const outcome=result.rows[0].outcome;
  if(outcome!=='reserved')return HELD(outcome==='existing'
   ?'execution-already-reserved':'authority-or-passkey-replay-denied');
  return {ok:true,status:'reserved',idempotencyKey:objective(p),
   grantId:proof.grantId,operationDigest:digest};
 }catch{return HELD('passkey-reservation-unavailable');}
}
