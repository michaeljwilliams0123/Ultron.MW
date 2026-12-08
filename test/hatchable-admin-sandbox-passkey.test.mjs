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
  const ownerKey=generateKeyPairSync('ec',{namedCurve:'prime256v1'});
  const publicJwk=ownerKey.publicKey.export({format:'jwk'});
  const send=body=>handleAdminSandboxPasskey({db,body,publicJwk});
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
  const statusRequest={mode:'status',...exact,challengeId:ch.challengeId};
  const pending=await send(statusRequest);
  assert.equal(pending.status,'prepared',JSON.stringify(pending));
  assert.equal(pending.proofVerified,false);
  assert.equal(pending.executionState,'not-recorded');
  assert.equal((await send({...statusRequest,plan:altered})).ok,false);
  assert.equal((await send({...statusRequest,grantId:'wrong-grant'})).ok,false);
  assert.equal((await send({...statusRequest,credentialId:'A'.repeat(43)})).ok,false);
  assert.equal((await send(cmd)).status,'verified');
  const observed=await send(statusRequest);
  assert.equal(observed.status,'observed',JSON.stringify(observed));
  assert.equal(observed.proofVerified,true);
  assert.equal(observed.executionState,'not-recorded');
  assert.equal(observed.providerWrites,0);
  assert.equal(observed.authorizesExecution,false);

  assert.equal((await send(cmd)).ok,false);
  const after=(await db.query('SELECT verified_at,consumed_at FROM brain_admin_passkey_stepup_challenges WHERE challenge_id=$1',[ch.challengeId])).rows[0];
  assert.ok(after.verified_at);
  assert.equal(after.consumed_at,null);
  const svc=createPostgresAdminSandboxAdmission({db});
  assert.equal((await svc.authority.verify(exact.plan,ch.planDigest)).grantId,exact.grantId);
  // Synthetic root key and separate passkey. No actual owner credential used.
  const signedPlan={...exact.plan,idempotencyKey:'admin:sandbox-signed',expiresAt:new Date(Date.now()+120000).toISOString()};
  const signedDigest=validateAdminSandboxPlan(signedPlan,new Date().toISOString()).planDigest;
  const versions=(await db.query('SELECT a.version AS profile,c.version AS stop FROM brain_owner_autonomy_profile a CROSS JOIN brain_runtime_control c WHERE a.id=1 AND c.id=1')).rows[0];
  const claims={schema:'ultron.security-grant.v1',issuer:'ultron-owner-authority',authorizedBy:'michaeljwilliams0123',audience:'ultron-cloud-brain',grantId:'owner-sandbox-signed',policySha:ADMIN_SANDBOX_POLICY_SHA,
   actor:'mcp:ultron',objectiveId:signedPlan.idempotencyKey,operation:signedPlan.operation,resource:'ultron:github:'+signedPlan.repository+':sha256:'+signedDigest,administrativeChange:true,
   profileVersion:Number(versions.profile),stopVersion:Number(versions.stop),notBefore:new Date(Date.now()-1000).toISOString(),expiresAt:signedPlan.expiresAt};
  const envelopeFor=(changes={})=>{const payload=JSON.stringify({...claims,...changes});return {payload,signature:sign('sha256',Buffer.from(payload),{key:ownerKey.privateKey,dsaEncoding:'ieee-p1363'}).toString('base64url')};};
  const request={mode:'prepare-signed',plan:signedPlan,credentialId,envelope:envelopeFor()};
  for(const envelope of [envelopeFor({stopVersion:claims.stopVersion+1}),envelopeFor({profileVersion:claims.profileVersion+1}),envelopeFor({administrativeChange:false}),envelopeFor({policySha:'b'.repeat(64)}),envelopeFor({resource:claims.resource.replace('Admin-Sandbox','Other')}),{...request.envelope,signature:'A'.repeat(86)}]){
   assert.equal((await send({...request,envelope})).ok,false);
  }
  assert.equal((await db.query('SELECT count(*)::int AS count FROM brain_authority_grants WHERE grant_id=$1',[claims.grantId])).rows[0].count,0);
  const signed=await send(request);
  assert.equal(signed.status,'prepared',JSON.stringify(signed));
  assert.equal(signed.grantId,claims.grantId);
  assert.equal(signed.planDigest,signedDigest);
  assert.equal((await send(request)).ok,false);
  assert.equal((await svc.authority.verify(signedPlan,signedDigest).catch(()=>null)),null);
  assert.equal((await send({mode:'submit',plan:signedPlan,grantId:signed.grantId,credentialId,proof:assertion(signed,8)})).status,'verified');
  assert.equal((await svc.authority.verify(signedPlan,signedDigest)).grantId,signed.grantId);
  const {verifyDelegatedGrant,consumeDelegatedGrant}=await import('../cloud/hatchable/lib/security-adjudicator.js');
  const scope={actor:claims.actor,objectiveId:claims.objectiveId,operation:claims.operation,resource:claims.resource,administrativeChange:true};
  await assert.rejects(verifyDelegatedGrant({envelope:request.envelope,publicJwk,request:scope}),/unsupported/);
  const verified=await verifyDelegatedGrant({envelope:request.envelope,publicJwk,request:scope,allowAdminSandbox:true});
  assert.equal((await consumeDelegatedGrant({db,verifiedGrant:verified})).ok,false);
  // Exercise the issued grant and the independently verified passkey through
  // the real PostgreSQL adapter and installation-bound executor, using only
  // a synthetic App key and a local provider double.
  const {executeAdminSandboxWithInstallation}=await import('../src/admin-sandbox-runtime.mjs');
  const appKey=generateKeyPairSync('rsa',{modulusLength:2048}).privateKey;
  const repo=signedPlan.repository,repoId=1475989901;
  let setting=false,patches=0,revocations=0;
  const token='synthetic-composed-token';
  const installation={id:456,app_id:123,account:{login:'michaeljwilliams0123'},suspended_at:null,permissions:{administration:'write',metadata:'read'}};
  const fetchImpl=async(url,init)=>{
   const path=url.slice('https://api.github.com'.length);
   const reply=(status,value)=>({status,ok:status>=200&&status<300,json:async()=>value});
   if(path==='/app')return reply(200,{id:123,slug:'synthetic-admin',owner:{login:'michaeljwilliams0123'}});
   if(path==='/app/installations/456'||path==='/repos/'+repo+'/installation')return reply(200,installation);
   if(path==='/app/installations/456/access_tokens'){
    assert.deepEqual(JSON.parse(init.body),{repository_ids:[repoId],permissions:{administration:'write'}});
    return reply(201,{token,expires_at:new Date(Date.now()+300000).toISOString(),repositories:[{id:repoId,full_name:repo}],permissions:{administration:'write',metadata:'read'}});
   }
   assert.equal(init.headers.Authorization,'Bearer '+token);
   if(path==='/installation/token'){revocations++;return reply(204,null);}
   assert.equal(path,'/repos/'+repo);
   if(init.method==='PATCH'){
    const row=(await db.query('SELECT state,dispatch_claimed_at FROM brain_admin_sandbox_attempts WHERE idempotency_key=$1',[signedPlan.idempotencyKey])).rows[0];
    assert.equal(row.state,'reserved');assert.ok(row.dispatch_claimed_at);
    assert.deepEqual(JSON.parse(init.body),{delete_branch_on_merge:true});
    patches++;setting=true;return reply(200,{});
   }
   return reply(200,{id:repoId,full_name:repo,delete_branch_on_merge:setting});
  };
  const runtime={db,plan:signedPlan,configuration:{appId:'123',installationId:'456',privateKey:appKey.export({type:'pkcs1',format:'pem'})},fetchImpl};
  const executed=await executeAdminSandboxWithInstallation(runtime);
  assert.equal(executed.state,'verified',JSON.stringify(executed));
  assert.equal(executed.tokenRevoked,true);
  assert.equal(patches,1);assert.equal(revocations,1);
  const receipt=(await db.query('SELECT state,dispatch_status,grant_id FROM brain_admin_sandbox_attempts WHERE idempotency_key=$1',[signedPlan.idempotencyKey])).rows[0];
  assert.deepEqual(receipt,{state:'verified',dispatch_status:200,grant_id:signed.grantId});
  assert.equal((await executeAdminSandboxWithInstallation(runtime)).state,'held');
  const executedStatus=await send({mode:'status',plan:signedPlan,credentialId,grantId:signed.grantId,challengeId:signed.challengeId});
  assert.equal(executedStatus.status,'observed');
  assert.equal(executedStatus.proofVerified,true);
  assert.equal(executedStatus.executionState,'verified');
  assert.equal(executedStatus.dispatchStatus,200);
  assert.equal(executedStatus.authorizesExecution,false);

  assert.equal(patches,1);assert.equal(revocations,1);
  const inverse=await make('inverse',false);
  const inv=await send({mode:'prepare',...inverse});
  assert.equal(inv.status,'prepared');
  assert.equal((await send({mode:'submit',...inverse,proof:assertion(inv,7)})).ok,false);
  await db.query('UPDATE brain_runtime_control SET paused=true,version=version+1 WHERE id=1');
  assert.equal((await send({mode:'submit',...inverse,proof:assertion(inv,9)})).ok,false);
  assert.equal((await db.query('SELECT verified_at FROM brain_admin_passkey_stepup_challenges WHERE challenge_id=$1',[inv.challengeId])).rows[0].verified_at,null);
  assert.equal((await db.query('SELECT sign_count::int FROM brain_owner_passkeys WHERE credential_id=$1',[credentialId])).rows[0].sign_count,8);
  assert.equal((await db.query('SELECT count(*)::int AS count FROM brain_admin_sandbox_attempts')).rows[0].count,1);
 }finally{await db.close();}
});
