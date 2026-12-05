import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,generateKeyPairSync,randomBytes,sign} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {handleAdminSandboxPasskey,ORIGIN} from '../cloud/hatchable/lib/admin-sandbox-passkey.js';
import {validateAdminSandboxPlan} from '../src/admin-executor.mjs';
import {ADMIN_SANDBOX_POLICY_SHA,createPostgresAdminSandboxAdmission} from '../src/admin-sandbox-postgres-admission.mjs';

test('owner-signed challenge advances only the exact sandbox plan, without dispatch',async()=>{
 const db=new PGlite();
 try{
  for(const name of ['0008_admin_grants.sql','0010_runtime_stop.sql','0016_owner_autonomy_profile.sql',
   '0033_owner_passkey_authority.sql','0034_owner_passkey_enrollment.sql','0046_admin_passkey_stepup.sql',
   '0060_admin_sandbox_admission.sql'])await db.exec(await readFile(new URL('../cloud/hatchable/migrations/'+name,import.meta.url),'utf8'));
  await db.query("UPDATE brain_owner_autonomy_profile SET preset='release' WHERE id=1");
  const {publicKey,privateKey}=generateKeyPairSync('ec',{namedCurve:'prime256v1'});
  const credentialId=randomBytes(32).toString('base64url');
  const hash='a'.repeat(64);
  const grant=async(id,key,op,resource,policy=hash)=>db.query(
   "INSERT INTO brain_authority_grants VALUES($1,$2,'mcp:ultron',$3,$4,$5,now()+interval '4 minutes')",[id,key,op,resource,policy]);
  await grant('enroll-test','enroll','owner.passkey.enroll','owner-passkey:'+credentialId);
  await db.query("INSERT INTO brain_owner_passkeys(credential_id,public_key_spki,label,enrollment_key,enrollment_fingerprint,enrolled_grant_id) VALUES($1,$2,'test','sandbox-passkey-test',$3,'enroll-test')",
   [credentialId,publicKey.export({type:'spki',format:'der'}).toString('base64url'),hash]);
  await grant('enable-test','enable','owner.admin.passkey.enable','owner-passkey:'+credentialId+':admin=true:vault=false:events=false');
  await db.query("INSERT INTO brain_admin_passkey_capabilities(credential_id,allow_admin_executor,approval_grant_id,approved_until) VALUES($1,true,'enable-test',now()+interval '3 minutes')",[credentialId]);
  const make=async(id,value)=>{
   const plan={schema:'ultron.admin.plan.v1',owner:'michaeljwilliams0123',repository:'michaeljwilliams0123/Ultron.MW-Admin-Sandbox',
    operation:'repository.settings.update',params:{setting:'delete_branch_on_merge',value},
    expected:{value:!value},idempotencyKey:'admin:sandbox-'+id,expiresAt:new Date(Date.now()+150000).toISOString(),maxCostCents:0};
   const {planDigest}=validateAdminSandboxPlan(plan,new Date().toISOString());
   await grant('sandbox-'+id,plan.idempotencyKey,plan.operation,'ultron:github:'+plan.repository+':sha256:'+planDigest,ADMIN_SANDBOX_POLICY_SHA);
   return {plan,grantId:'sandbox-'+id,credentialId};
  };
  const send=body=>handleAdminSandboxPasskey({db,body});
  function assertion(ch,count,origin=ORIGIN){
   const client=Buffer.from(JSON.stringify({type:'webauthn.get',origin,challenge:ch.challenge}));
   const auth=Buffer.alloc(37);
   createHash('sha256').update(ch.rpId).digest().copy(auth);
   auth[32]=5;
   auth.writeUInt32BE(count,33);
   const signature=sign('sha256',Buffer.concat([auth,createHash('sha256').update(client).digest()]),privateKey);
   return {challengeId:ch.challengeId,authenticatorData:auth.toString('base64url'),
    clientDataJSON:client.toString('base64url'),signature:signature.toString('base64url')};
  }
  const exact=await make('forward',true);
  const ch=await send({mode:'prepare',...exact});
  assert.equal(ch.status,'prepared',JSON.stringify(ch));
  assert.equal((await send({mode:'prepare',...exact})).ok,false);
  const cmd={mode:'submit',...exact,proof:assertion(ch,7)};
  const altered={...exact.plan,params:{...exact.plan.params,value:false},expected:{value:true}};
  assert.equal((await send({...cmd,plan:altered})).ok,false);
  assert.equal((await send({...cmd,proof:assertion(ch,7,'https://example.invalid')})).ok,false);
  assert.equal((await send(cmd)).status,'verified');
  assert.equal((await send(cmd)).ok,false);
  const after=(await db.query('SELECT verified_at,consumed_at FROM brain_admin_passkey_stepup_challenges WHERE challenge_id=$1',[ch.challengeId])).rows[0];
  assert.ok(after.verified_at);
  assert.equal(after.consumed_at,null);
  const svc=createPostgresAdminSandboxAdmission({db});
  assert.equal((await svc.authority.verify(exact.plan,ch.planDigest)).grantId,exact.grantId);
  const inverse=await make('inverse',false);
  const inv=await send({mode:'prepare',...inverse});
  assert.equal(inv.status,'prepared');
  assert.equal((await send({mode:'submit',...inverse,proof:assertion(inv,7)})).ok,false);
  await db.query('UPDATE brain_runtime_control SET paused=true,version=version+1 WHERE id=1');
  assert.equal((await send({mode:'submit',...inverse,proof:assertion(inv,8)})).ok,false);
  assert.equal((await db.query('SELECT verified_at FROM brain_admin_passkey_stepup_challenges WHERE challenge_id=$1',[inv.challengeId])).rows[0].verified_at,null);
  assert.equal((await db.query('SELECT sign_count::int FROM brain_owner_passkeys WHERE credential_id=$1',[credentialId])).rows[0].sign_count,7);
  assert.equal((await db.query('SELECT count(*)::int AS count FROM brain_admin_sandbox_attempts')).rows[0].count,0);
 }finally{await db.close();}
});
