import {createHash} from 'node:crypto';
import {prepareMergePolicyProposal} from './standing-merge-policy.js';
import {verifyOwnerPasskeyAssertion} from './webauthn-owner.js';

const deny=reason=>({ok:false,reason,authorizesMerge:false});
function snapshot(policy){
 const p=prepareMergePolicyProposal(policy);
 if(!p.ok)return null;
 const json=JSON.stringify(policy),value=JSON.parse(json);
 const second=prepareMergePolicyProposal(value);
 if(!second.ok||p.digest!==second.digest)return null;
 return {value,json,digest:second.digest};
}
function challenge(digest,nonce){
 const hex=createHash('sha256').update('ultron.merge-enrollment.v1:'+digest+':'+nonce).digest('hex');
 return btoa(String.fromCharCode(...hex.match(/../g).map(h=>parseInt(h,16)))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
}

// Trusted owner-side adapter only. No MCP or HTTP handler exposes this candidate.
export async function prepareDisabledMergeEnrollment({db,policy}={}){
 try{
  const s=snapshot(policy);if(!s||typeof db?.query!=='function')return deny('invalid-proposal');
  const p=s.value,nonce=globalThis.crypto.randomUUID();
  const r=await db.query(
   `INSERT INTO brain_merge_policy_challenges(policy_id,policy_sha256,nonce,credential_id,policy_version,stop_version,expires_at)
   SELECT $1,$2,$3,$4,$5,$6,clock_timestamp()+interval '5 minutes'
   WHERE EXISTS(SELECT 1 FROM brain_runtime_control WHERE id=1 AND paused=FALSE AND version::bigint=$6 FOR SHARE)
   AND EXISTS(SELECT 1 FROM brain_owner_passkeys WHERE credential_id=$4 AND revoked_at IS NULL FOR SHARE)
   AND NOT EXISTS(SELECT 1 FROM brain_standing_merge_policies WHERE policy_version >= $5)
   ON CONFLICT DO NOTHING RETURNING expires_at`,
   [p.policyId,s.digest,nonce,p.ownerCredentialId,p.policyVersion,p.stopVersion]);
  if(r?.rows?.length!==1)return deny('challenge-unavailable');
  return {ok:true,policyDigest:s.digest,challenge:challenge(s.digest,nonce),expiresAt:r.rows[0].expires_at,authorizesMerge:false};
 }catch{return deny('challenge-unavailable');}
}
export async function submitDisabledMergeEnrollment({db,policy,proof}={}){
 try{
  const s=snapshot(policy);if(!s||typeof db?.query!=='function')return deny('invalid-proposal');
  const p=s.value;
  const r=await db.query(
   `SELECT ch.nonce,k.public_key_spki,k.sign_count FROM brain_merge_policy_challenges ch
    JOIN brain_owner_passkeys k ON k.credential_id=ch.credential_id
    WHERE ch.policy_id=$1 AND ch.policy_sha256=$2 AND ch.credential_id=$3 AND ch.policy_version=$4
    AND ch.stop_version=$5 AND ch.used_at IS NULL AND ch.expires_at>clock_timestamp() AND k.revoked_at IS NULL`,
   [p.policyId,s.digest,p.ownerCredentialId,p.policyVersion,p.stopVersion]);
  if(r?.rows?.length!==1)return deny('challenge-stale-or-unavailable');
  const key=r.rows[0];
  const input={credentialId:proof?.credentialId,authenticatorData:proof?.authenticatorData,clientDataJSON:proof?.clientDataJSON,signature:proof?.signature};
  const verified=await verifyOwnerPasskeyAssertion({...input,expectedCredentialId:p.ownerCredentialId,publicKeySpki:key.public_key_spki,challenge:challenge(s.digest,key.nonce)});
  const count=verified.signCount,previous=Number(key.sign_count);
  if(!Number.isSafeInteger(previous)||previous<0||!((count===0&&previous===0)||count>previous))return deny('passkey-counter-replayed');
  const proofHash=createHash('sha256').update(JSON.stringify(input)).digest('hex');
  const saved=await db.query(
   `WITH claimed AS (
     UPDATE brain_merge_policy_challenges ch SET used_at=clock_timestamp()
     WHERE ch.policy_id=$1 AND ch.policy_sha256=$2 AND ch.credential_id=$3 AND ch.policy_version=$4
      AND ch.stop_version=$5 AND ch.nonce=$6 AND ch.used_at IS NULL AND ch.expires_at>clock_timestamp()
      AND EXISTS(SELECT 1 FROM brain_runtime_control WHERE id=1 AND paused=FALSE AND version::bigint=$5 FOR SHARE)
      AND EXISTS(SELECT 1 FROM brain_owner_passkeys WHERE credential_id=$3 AND revoked_at IS NULL AND public_key_spki=$7
       AND ((sign_count=0 AND $13=0) OR $13>sign_count) FOR UPDATE)
      AND NOT EXISTS(SELECT 1 FROM brain_standing_merge_policies WHERE policy_version >= $4)
      AND clock_timestamp() >= $11::timestamptz AND clock_timestamp() < $12::timestamptz
     RETURNING policy_id
    ), counter AS (
     UPDATE brain_owner_passkeys SET sign_count=$13,last_used_at=clock_timestamp()
     WHERE credential_id=$3 AND revoked_at IS NULL AND public_key_spki=$7
      AND ((sign_count=0 AND $13=0) OR $13>sign_count) AND EXISTS(SELECT 1 FROM claimed)
     RETURNING credential_id
    )
    INSERT INTO brain_standing_merge_policies(policy_id,policy_version,policy_sha256,owner_credential_id,stop_version,delegate_app_id,policy_json,proof_sha256,enabled)
    SELECT $1,$4,$2,$3,$5,$8,$9::jsonb,$10,FALSE FROM claimed CROSS JOIN counter ON CONFLICT DO NOTHING RETURNING policy_id,enabled`,
   [p.policyId,s.digest,p.ownerCredentialId,p.policyVersion,p.stopVersion,key.nonce,key.public_key_spki,p.delegateAppId,s.json,proofHash,p.notBefore,p.expiresAt,count]);
  if(saved?.rows?.length!==1)return deny('enrollment-not-recorded');
  return {ok:true,policyId:p.policyId,policyDigest:s.digest,enabled:false,authorizesMerge:false};
 }catch{return deny('enrollment-denied');}
}
