import test from 'node:test';
import assert from 'node:assert/strict';
import {webcrypto,createVerify} from 'node:crypto';
import {verifyDelegatedGrant,consumeDelegatedGrant} from '../cloud/hatchable/lib/security-adjudicator.js';

const subtle=webcrypto.subtle;
const base={
 schema:'ultron.security-grant.v1',
 grantId:'owner-approved-20261025-001',
 issuer:'ultron-owner-authority',authorizedBy:'michaeljwilliams0123',
 audience:'ultron-cloud-brain',
 actor:'worker:destiny',
 objectiveId:'issue-95-reconcile',
 operation:'repo.issue.create',
 resource:'michaeljwilliams0123/mahoraga',
 policySha:'a'.repeat(64),
 notBefore:'2026-10-25T10:00:00.000Z',
 expiresAt:'2026-10-25T10:10:00.000Z',
 administrativeChange:false,
 profileVersion:5,stopVersion:3
};
const request={
 actor:base.actor,objectiveId:base.objectiveId,
 operation:base.operation,resource:base.resource,administrativeChange:false
};
let keys;
async function keyPair(){return keys??=await subtle.generateKey(
 {name:'ECDSA',namedCurve:'P-256'},true,['sign','verify']);}
async function signed(grant=base){
 const pair=await keyPair(),payload=JSON.stringify(grant);
 const signature=await subtle.sign({name:'ECDSA',hash:'SHA-256'},pair.privateKey,
  new TextEncoder().encode(payload));
 return {payload,signature:Buffer.from(signature).toString('base64url')};
}
async function check(grant=base,otherRequest=request,now='2026-10-25T10:05:00.000Z',allowBranchOnce=false){
 const pair=await keyPair();
 return verifyDelegatedGrant({envelope:await signed(grant),
  publicJwk:await subtle.exportKey('jwk',pair.publicKey),
  request:otherRequest,now,subtle,allowBranchOnce});
}
test('owner-signed capability authorizes one exact worker/objective/operation/resource',async()=>{
 const result=await check();
 assert.deepEqual(result,{
  authorized:true,authorizedBy:'michaeljwilliams0123',grantId:base.grantId,actor:base.actor,
  objectiveId:base.objectiveId,operation:base.operation,resource:base.resource,
  policySha:base.policySha,profileVersion:5,stopVersion:3,
  notBefore:base.notBefore,expiresAt:base.expiresAt,administrativeChange:false
 });
 assert.equal('privateKey' in result,false);
 // Hatchable V8 can hash, but cannot import asymmetric WebCrypto keys.
 const pair=await keyPair();
 const isolateVerified=await verifyDelegatedGrant({envelope:await signed(),
  publicJwk:await subtle.exportKey('jwk',pair.publicKey),request,
  now:'2026-10-25T10:05:00.000Z',subtle:{digest:subtle.digest.bind(subtle)}});
 assert.equal(isolateVerified.grantId,base.grantId);
});
test('editing signed grant details after issuance fails cryptographic verification',async()=>{
 const pair=await keyPair(),envelope=await signed();
 envelope.payload=JSON.stringify({...base,resource:'michaeljwilliams0123/Ultron.MW'});
 await assert.rejects(verifyDelegatedGrant({envelope,
  publicJwk:await subtle.exportKey('jwk',pair.publicKey),
  request:{...request,resource:'michaeljwilliams0123/Ultron.MW'},
  now:'2026-10-25T10:05:00.000Z',subtle}),/invalid-grant-signature/);
});
test('expired or not-yet-active grants never authorize execution',async()=>{
 await assert.rejects(check(base,request,'2026-10-25T10:10:00.001Z'),/grant-expired/);
 await assert.rejects(check(base,request,'2026-10-25T09:59:59.999Z'),/grant-not-yet-valid/);
});
test('worker identity, objective and resource must match every signed claim',async()=>{
 for(const mismatch of [
  {...request,actor:'worker:mike'},
  {...request,objectiveId:'other-objective'},
  {...request,resource:'michaeljwilliams0123/Ultron.MW'},
  {...request,operation:'repo.verify.dispatch'}
 ]){
  await assert.rejects(check(base,mismatch),/grant-scope-mismatch/);
 }
});
test('privilege changes require owner-signed administrative-change authority',async()=>{
 await assert.rejects(check(base,{...request,operation:'permissions.change',
  administrativeChange:true}),/grant-scope-mismatch/);
 const admin={...base,operation:'permissions.change',administrativeChange:true,
  grantId:'owner-approved-20261025-002'};
 const result=await check(admin,{...request,operation:'permissions.change',
  administrativeChange:true});
 assert.equal(result.authorized,true);
 assert.equal(result.administrativeChange,true);
});
test('long-lived grants and forbidden credential exfiltration operations fail closed',async()=>{
 await assert.rejects(check({...base,expiresAt:'2026-10-25T11:00:00.000Z'}),/grant-ttl-exceeded/);
 const forbidden={...base,operation:'credentials.export'};
 await assert.rejects(check(forbidden,{...request,operation:'credentials.export'}),/unsupported-grant-operation/);
});
test('one-time consumption writes an event atomically and rejects replay',async()=>{
 const calls=[];
 const db={query:async(sql,params)=>{
  calls.push({sql,params});
  return {rows:calls.length===1?[{grant_id:base.grantId,receipt_id:101}]:[]};
 }};
 const at=new Date();
 const live={...base,notBefore:new Date(at.getTime()-60_000).toISOString(),
  expiresAt:new Date(at.getTime()+10*60_000).toISOString()};
 const verified=await check(live,request,at.toISOString());
 const first=await consumeDelegatedGrant({db,verifiedGrant:verified});
 assert.deepEqual(first,{ok:true,grantId:base.grantId,receiptId:101});
 assert.match(calls[0].sql,/ON CONFLICT\s*\(grant_id\)\s*DO NOTHING/);
 assert.match(calls[0].sql,/INSERT INTO brain_events/);
 const replay=await consumeDelegatedGrant({db,verifiedGrant:verified});
 assert.deepEqual(replay,{ok:false,error:'grant-replayed'});
});
test('unverified plain objects cannot be consumed as execution authority',async()=>{
 let writes=0;
 const db={query:async()=>{writes++;return {rows:[]};}};
 await assert.rejects(consumeDelegatedGrant({db,verifiedGrant:{
  ...base,authorized:true}}),/invalid-verified-grant/);
 assert.equal(writes,0);
});

test('impossible calendar dates are rejected before SQL timestamp casting',async()=>{
 await assert.rejects(check({...base,expiresAt:'2026-02-30T10:10:00.000Z'}),
  /invalid-grant-time/);
});
test('database admission itself rejects expired grants if execution waits after verifier',async()=>{
 const at=new Date(),live={...base,notBefore:new Date(at.getTime()-60_000).toISOString(),
  expiresAt:new Date(at.getTime()+10*60_000).toISOString()};
 const verified=await check(live,request,at.toISOString());
 const db={query:async(sql)=>{
  assert.match(sql,/clock_timestamp\(\)/);
  return {rows:[{grant_id:null,receipt_id:null,expired:true}]};
 }};
 const result=await consumeDelegatedGrant({db,verifiedGrant:verified});
 assert.deepEqual(result,{ok:false,error:'grant-expired'});
});

test('unversioned signatures cannot be consumed after a profile or stop change',async()=>{
 const at=new Date(),legacy={...base,
  notBefore:new Date(at.getTime()-1000).toISOString(),
  expiresAt:new Date(at.getTime()+60000).toISOString()};
 delete legacy.profileVersion;
 delete legacy.stopVersion;
 const verified=await check(legacy,request,at.toISOString());
 let writes=0;
 const result=await consumeDelegatedGrant({db:{query:async()=>{writes++;return {rows:[]};}},
  verifiedGrant:verified});
 assert.deepEqual(result,{ok:false,error:'grant-unbound'});
 assert.equal(writes,0);
});

test('signed grant consumption is fenced to the current owner profile and stop versions',async()=>{
 const at=new Date(),live={...base,
  notBefore:new Date(at.getTime()-1000).toISOString(),
  expiresAt:new Date(at.getTime()+60000).toISOString()};
 const verified=await check(live,request,at.toISOString());
 let queries=0;
 const result=await consumeDelegatedGrant({db:{query:async(sql,params)=>{
  queries++;
  assert.match(sql,/JOIN brain_runtime_control c/);
  assert.match(sql,/FOR SHARE/);
  assert.match(sql,/NOT c.paused/);
  assert.match(sql,/a.max_paid_cents=0/);
  assert.match(sql,/jsonb_exists\(a.allowed_operations,\$4::text\)/);
  assert.match(sql,/a.version=\$8/);
  assert.match(sql,/c.version=\$9/);
  assert.deepEqual(params.slice(7),[5,3]);
  return {rows:[{grant_id:null,receipt_id:null,expired:false,denied:true}]};
 }},verifiedGrant:verified});
 assert.deepEqual(result,{ok:false,error:'authority-denied'});
 assert.equal(queries,1);
});


test('C04: exact owner-signed PR comment grant is bound to one repository, PR, digest and five-minute expiry',async()=>{
 const resource='github:pr-comment:michaeljwilliams0123/Ultron.MW:390:sha256:'+'b'.repeat(64);
 const start='2026-11-10T20:00:00.000Z';
 const grant={...base,grantId:'owner-c04-pr-comment-20261110',
  actor:'worker:coordinator',objectiveId:'c04-pr-390-comment',
  operation:'pr.comment',resource,
  policySha:'742eeeaa209cebeb376c23778918082ebc07efa1b25f9ecb2ad77a3acf82a7ac',
  notBefore:start,expiresAt:'2026-11-10T20:04:59.000Z',
  profileVersion:7,stopVersion:5,administrativeChange:false};
 const scope={actor:grant.actor,objectiveId:grant.objectiveId,
  operation:grant.operation,resource:grant.resource,administrativeChange:false};
 const accepted=await check(grant,scope,'2026-11-10T20:01:00.000Z');
 assert.equal(accepted.authorized,true);
 assert.equal(accepted.operation,'pr.comment');
 assert.equal(accepted.resource,resource);
 assert.equal(accepted.profileVersion,7);
 assert.equal(accepted.stopVersion,5);
 for(const invalid of [
  'github:pr-comment:michaeljwilliams0123/Ultron.MW:*:sha256:'+'b'.repeat(64),
  'github:pr-comment:attacker/Ultron.MW:390:sha256:'+'b'.repeat(64),
  'github:pr-comment:michaeljwilliams0123/Ultron.MW:0:sha256:'+'b'.repeat(64),
  'github:pr-comment:michaeljwilliams0123/Ultron.MW:390:sha256:'+'B'.repeat(64),
  'github:pr-comment:michaeljwilliams0123/Ultron.MW:390',
  'michaeljwilliams0123/Ultron.MW'
 ])await assert.rejects(check({...grant,resource:invalid},
  {...scope,resource:invalid},'2026-11-10T20:01:00.000Z'),/invalid-grant-pr-comment-scope/);
 await assert.rejects(check({...grant,administrativeChange:true},
  {...scope,administrativeChange:true},'2026-11-10T20:01:00.000Z'),
  /invalid-grant-pr-comment-scope/);
 await assert.rejects(check({...grant,expiresAt:'2026-11-10T20:05:01.000Z'},
  scope,'2026-11-10T20:01:00.000Z'),/grant-ttl-exceeded/);
 await assert.rejects(check(grant,{...scope,resource:
  'github:pr-comment:michaeljwilliams0123/Ultron.MW:391:sha256:'+'b'.repeat(64)},
  '2026-11-10T20:01:00.000Z'),/grant-scope-mismatch/);
 // #420: a pr.comment grant with any other policySha is refused.
 for(const policySha of ['a'.repeat(64),undefined])
  await assert.rejects(check({...grant,policySha},scope,'2026-11-10T20:01:00.000Z'),
   /invalid-grant-(policy|claims)/);
});

test('Hatchable ECDSA verifier bridge accepts a minimal update/verify provider without end()',async()=>{
 const mod=await import('../cloud/hatchable/lib/security-adjudicator.js');
 const pair=await keyPair(),envelope=await signed();
 const publicJwk=await subtle.exportKey('jwk',pair.publicKey);
 const raw=Uint8Array.from(Buffer.from(envelope.signature,'base64url'));
 let calls=0;
 const provider=algorithm=>{
  assert.equal(algorithm,'sha256');
  let bytes;
  return {
   update(input){bytes=Buffer.from(input);calls++;return this;},
   verify(pem,signature,encoding){
    calls++;
    const native=createVerify('SHA256');
    native.update(bytes);
    return native.verify(pem,signature,encoding);
   }
  };
 };
 const accepted=mod.verifyOwnerSignatureWithProvider({
  payload:envelope.payload,signatureRaw:raw,publicJwk,createVerifier:provider});
 assert.equal(accepted,true);
 assert.equal(calls,2,'provider only needs update and verify');
 const corrupted=new Uint8Array(raw);corrupted[0]^=1;
 assert.equal(mod.verifyOwnerSignatureWithProvider({
  payload:envelope.payload,signatureRaw:corrupted,publicJwk,createVerifier:provider}),false);
 assert.throws(()=>mod.verifyOwnerSignatureWithProvider({
  payload:envelope.payload,signatureRaw:raw,publicJwk,
  createVerifier:()=>({update(){throw Error('provider-side-effect')},verify(){return true}})}),
 /grant-signature-provider-update-error/);
});

test('Hatchable crypto bridge verifies string UTF-8 payload and base64 DER signature',async()=>{
 const mod=await import('../cloud/hatchable/lib/security-adjudicator.js');
 const pair=await keyPair(),envelope=await signed();
 const publicJwk=await subtle.exportKey('jwk',pair.publicKey);
 const raw=Uint8Array.from(Buffer.from(envelope.signature,'base64url'));
 let message;
 const provider=algorithm=>{
  assert.equal(algorithm,'sha256');
  return {
   update(payload,encoding){
    assert.equal(typeof payload,'string','host bridge expects string input');
    assert.equal(encoding,'utf8','UTF-8 encoding is explicit');
    message=payload;
    return this;
   },
   verify(pem,signature,encoding){
    assert.equal(typeof pem,'string');
    assert.equal(typeof signature,'string','host bridge expects base64 DER string');
    assert.equal(encoding,'base64');
    const native=createVerify('SHA256');
    native.update(message,'utf8');
    return native.verify(pem,signature,encoding);
   }
  };
 };
 assert.equal(mod.verifyOwnerSignatureWithProvider({
  payload:envelope.payload,signatureRaw:raw,publicJwk,createVerifier:provider}),true);
 const corrupted=new Uint8Array(raw);corrupted[0]^=1;
 assert.equal(mod.verifyOwnerSignatureWithProvider({
  payload:envelope.payload,signatureRaw:corrupted,publicJwk,createVerifier:provider}),false);
 assert.throws(()=>mod.verifyOwnerSignatureWithProvider({
  payload:envelope.payload,signatureRaw:raw,publicJwk,
  createVerifier:()=>({update(){throw Error('host-update-failed')},verify(){return true}})}),
  /grant-signature-provider-update-error/);
 assert.throws(()=>mod.verifyOwnerSignatureWithProvider({
  payload:envelope.payload,signatureRaw:raw,publicJwk,
  createVerifier:()=>({update(){return this},verify(){throw Error('host-verify-failed')}})}),
  /grant-signature-provider-verify-error/);
});

test('C04 PR-comment and #412 branch policies remain independently pinned after main integration',async()=>{
 const now='2026-11-10T20:01:00.000Z';
 const make=(operation,resource,policySha,grantId)=>({
  ...base,operation,resource,policySha,grantId,
  notBefore:'2026-11-10T20:00:00.000Z',
  expiresAt:'2026-11-10T20:04:00.000Z'
 });
 const comment=make('pr.comment',
  'github:pr-comment:michaeljwilliams0123/Ultron.MW:390:sha256:'+'a'.repeat(64),
  '742eeeaa209cebeb376c23778918082ebc07efa1b25f9ecb2ad77a3acf82a7ac',
  'merged-policy-comment-001');
 const branch=make('repair.branch.create',
  'github:branch:michaeljwilliams0123/Ultron.MW:ultron/canary-test123:sha256:'+'b'.repeat(64),
  (await import('../cloud/hatchable/lib/security-adjudicator.js')).BRANCH_POLICY_SHA,
  'merged-policy-branch-001');
 const scope=g=>({...request,operation:g.operation,resource:g.resource});
 assert.equal((await check(comment,scope(comment),now)).operation,'pr.comment');
 assert.equal((await check(branch,scope(branch),now)).operation,'repair.branch.create');
 await assert.rejects(check({...comment,policySha:branch.policySha},scope(comment),now),/invalid-grant-policy/);
 await assert.rejects(check({...branch,policySha:comment.policySha},scope(branch),now),/invalid-grant-branch-policy/);
});

test('#527: only the exact canonical branch can use a non-expiring one-shot signature',async()=>{
 const task='hb-'+'1'.repeat(24);
 const {BRANCH_POLICY_SHA, reserveBranchExecution}=await import('../cloud/hatchable/lib/security-adjudicator.js');
 const durable={...base,schema:'ultron.security-branch-grant.v2',
  actor:'worker:builder',objectiveId:'ultron-task-'+task,
  operation:'repair.branch.create',policySha:BRANCH_POLICY_SHA,
  resource:'github:branch:michaeljwilliams0123/Ultron.MW:ultron/canary-'+task+':sha256:'+'a'.repeat(64),
  expiresAt:null};
 const scope=g=>({actor:g.actor,objectiveId:g.objectiveId,operation:g.operation,
  resource:g.resource,administrativeChange:g.administrativeChange});
 await assert.rejects(check(durable,scope(durable),'2036-10-25T10:05:00.000Z'),/invalid-branch-once-grant/);
 const verified=await check(durable,scope(durable),'2036-10-25T10:05:00.000Z',true);
 assert.equal(verified.expiresAt,null);
 const calls=[];
 const db={query:async(sql,params)=>{
  calls.push({sql,params});
  return {rows:[{outcome:'reserved',receipt_id:1}]};
 }};
 const reservation=await reserveBranchExecution({db,verifiedGrant:verified,
  idempotencyKey:durable.objectiveId,targetBranch:'ultron/canary-'+task,operationDigest:'a'.repeat(64)});
 assert.equal(reservation.ok,true);
 assert.equal(calls[0].params[4],'infinity');
 assert.equal((await consumeDelegatedGrant({db,verifiedGrant:verified})).ok,false);
 assert.equal(calls.length,1);
 for(const invalid of [
  {...durable,operation:'repo.issue.create'},
  {...durable,actor:'worker:other'},
  {...durable,objectiveId:'ultron-task-other'},
  {...durable,profileVersion:undefined,stopVersion:undefined},
  {...durable,resource:durable.resource.replace('canary-hb-','canary-zz-')},
  {...durable,expiresAt:base.expiresAt},
  {...durable,schema:base.schema}
 ]) await assert.rejects(check(invalid,scope(invalid),'2036-10-25T10:05:00.000Z',true));
 await assert.rejects(check(durable,scope(durable),'2026-10-25T09:59:00.000Z',true),/grant-not-yet-valid/);
 await assert.rejects(check(durable,{...scope(durable),resource:durable.resource.replace(/a{64}$/,'b'.repeat(64))},
  '2036-10-25T10:05:00.000Z',true),/grant-scope-mismatch/);
});

test('#527: no-expiry execution proof still requires exact durable record and live authority',async()=>{
 const {readFile}=await import('node:fs/promises');
 const root=new URL('../cloud/hatchable/lib/',import.meta.url);
 const source=(await readFile(new URL('github-branch-canary.js',root),'utf8'))
  .replace("'lib/security-adjudicator.js'",JSON.stringify(new URL('security-adjudicator.js',root).href))
  .replace("'lib/master-pipeline.js'",JSON.stringify(new URL('master-pipeline.js',root).href))
  .replace("'lib/rsa-pkcs1-sign.js'",JSON.stringify(new URL('rsa-pkcs1-sign.js',root).href));
 const {createBranchAuthorizationVerifier}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
 const {BRANCH_POLICY_SHA}=await import('../cloud/hatchable/lib/security-adjudicator.js');
 const task='hb-'+'1'.repeat(24),targetBranch='ultron/canary-'+task;
 const repository='michaeljwilliams0123/Ultron.MW',operationDigest='a'.repeat(64);
 const intent={repository,targetBranch,operationDigest,personaRole:'builder',idempotencyKey:'ultron-task-'+task};
 const durable={...base,schema:'ultron.security-branch-grant.v2',
  actor:'worker:builder',objectiveId:intent.idempotencyKey,operation:'repair.branch.create',
  resource:'github:branch:'+repository+':'+targetBranch+':sha256:'+operationDigest,
  policySha:BRANCH_POLICY_SHA,expiresAt:null};
 const grant=await check(durable,durable,'2036-10-25T10:05:00.000Z',true);
 const row={grant_id:grant.grantId,operation:grant.operation,resource:grant.resource,
  operation_digest:operationDigest,repository,target_branch:targetBranch,persona_role:'builder',
  state:'in_flight',authority_live:true,expires_at:null,no_expiry:true};
 let result=row;
 const auth=createBranchAuthorizationVerifier({verifiedGrant:grant,clock:()=>Date.parse('2036-10-25T10:05:00Z'),
  db:{query:async(sql,params)=>{
   assert.deepEqual(params,[intent.idempotencyKey,grant.profileVersion,grant.stopVersion]);
   assert.match(sql,/NOT c.paused/);
   assert.match(sql,/revoked_at IS NULL/);
   return {rows:[result]};
  }}});
 const proof=await auth.verify(intent);
 assert.equal(proof.expiresAt,null);
 assert.equal(proof.validity,'until-consumed-or-revoked');
 for(const changed of [{authority_live:false},{state:'completed'},{no_expiry:false},
  {expires_at:new Date()},{grant_id:'different-grant'},{operation_digest:'b'.repeat(64)}]){
  result={...row,...changed};
  await assert.rejects(auth.verify(intent),/authorization-rejected/);
 }
});
