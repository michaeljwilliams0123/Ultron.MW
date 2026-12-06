import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,createSign,generateKeyPairSync} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {database,canary,SOURCE,APP,github} from './helpers/github-branch-canary-fixture.mjs';
const root=new URL('../cloud/hatchable/',import.meta.url);
// Resolve Hatchable's lib aliases exactly as the existing C04 tests do.
const data=s=>'data:text/javascript;base64,'+Buffer.from(s).toString('base64');
const file=p=>new URL(p,root);
const branchUrl=data((await readFile(file('lib/github-branch-canary.js'),'utf8'))
 .replace("'lib/master-pipeline.js'",JSON.stringify(file('lib/master-pipeline.js').href))
 .replace("'lib/security-adjudicator.js'",JSON.stringify(file('lib/security-adjudicator.js').href))
 .replace("'lib/rsa-pkcs1-sign.js'",JSON.stringify(file('lib/rsa-pkcs1-sign.js').href)));
const src=(await readFile(file('lib/github-branch-passkey.js'),'utf8'))
 .replace("'lib/github-branch-canary.js'",JSON.stringify(branchUrl))
 .replace("'lib/webauthn-owner.js'",JSON.stringify(file('lib/webauthn-owner.js').href));
const {beginBranchPasskeyChallenge,verifyAndReserveBranchPasskey}=await import(data(src));
const passkeyUrl=data(src);
const executeSrc=(await readFile(file('lib/github-branch-passkey-execute.js'),'utf8'))
 .replace("'lib/github-branch-canary.js'",JSON.stringify(branchUrl))
 .replace("'lib/github-branch-passkey.js'",JSON.stringify(passkeyUrl))
 .replace("'lib/master-pipeline.js'",JSON.stringify(file('lib/master-pipeline.js').href));
const {runBranchPasskeyCanary}=await import(data(executeSrc));
async function setup(t){
 const db=await database(t,{passkey:false});
 for(const m of ['0050_c04_passkey_comment_authority.sql','0059_github_branch_passkey_authority.sql'])
  await db.exec(await readFile(file('migrations/'+m),'utf8'));
 const key=generateKeyPairSync('ec',{namedCurve:'prime256v1'});
 const credentialId=Buffer.from('mobile-branch-test-credential').toString('base64url');
 await db.query("INSERT INTO brain_authority_grants(grant_id,objective_id,actor,operation,resource,policy_sha,expires_at) VALUES('owner-passkey-bootstrap-test','owner-passkey-test','michaeljwilliams0123','owner.passkey.enroll',$1,$2,now()+interval '1 hour')",['sha256:'+'a'.repeat(64),'b'.repeat(64)]);
 await db.query("INSERT INTO brain_owner_passkeys(credential_id,public_key_spki,label,enrollment_key,enrollment_fingerprint,enrolled_grant_id) VALUES($1,$2,'Mobile test','owner-passkey-test',$3,'owner-passkey-bootstrap-test')",[credentialId,key.publicKey.export({format:'der',type:'spki'}).toString('base64url'),'e'.repeat(64)]);
 const {prepared}=await canary.prepareBranchCanary({db,sourceSha:SOURCE});
 return {db,key,credentialId,prepared};
}
const begin=s=>beginBranchPasskeyChallenge({db:s.db,prepared:s.prepared,credentialId:s.credentialId,expectedProfileVersion:7,expectedStopVersion:5});
function proof(s,ch,{origin='https://ultron-mw-cloud.hatchable.site',rpId='ultron-mw-cloud.hatchable.site',flags=5,signCount=1,signingKey=s.key.privateKey}={}){
 const count=Buffer.alloc(4);count.writeUInt32BE(signCount);
 const auth=Buffer.concat([createHash('sha256').update(rpId).digest(),Buffer.from([flags]),count]);
 const client=Buffer.from(JSON.stringify({type:'webauthn.get',challenge:ch.challenge,origin,crossOrigin:false}));
 return {grantId:ch.grantId,credentialId:s.credentialId,authenticatorData:auth.toString('base64url'),clientDataJSON:client.toString('base64url'),signature:createSign('sha256').update(Buffer.concat([auth,createHash('sha256').update(client).digest()])).sign(signingKey).toString('base64url')};
}
const submit=(s,ch,opts)=>verifyAndReserveBranchPasskey({db:s.db,prepared:s.prepared,proof:proof(s,ch,opts)});
const rows=async s=>(await s.db.query('SELECT * FROM github_idempotent_executions')).rows;
test('owner WebAuthn reserves exactly one canonical branch and rejects replay',async t=>{
 const s=await setup(t),ch=await begin(s);assert.equal(ch.ok,true);
 const r=await submit(s,ch);assert.equal(r.ok,true);assert.equal(r.status,'reserved');
 const [row]=await rows(s);assert.equal(row.target_branch,s.prepared.branch);
 assert.equal(row.operation_digest,s.prepared.planSha256);assert.equal(row.grant_id,ch.grantId);
 assert.equal(row.state,'reserved');assert.equal((await submit(s,ch)).ok,false);assert.equal((await rows(s)).length,1);
});
test('cross-origin, wrong RP, missing UV and wrong key cannot reserve',async t=>{
 const s=await setup(t),ch=await begin(s);
 for(const options of [{origin:'https://wrong.invalid'},{rpId:'wrong.invalid'},{flags:1},{signingKey:generateKeyPairSync('ec',{namedCurve:'prime256v1'}).privateKey}])
  assert.equal((await submit(s,ch,options)).ok,false);
 assert.equal((await rows(s)).length,0);
});
test('changed target, stale stop version and revoked credential cannot reserve',async t=>{
 const s=await setup(t),ch=await begin(s);
 const {prepared}=await canary.prepareBranchCanary({db:s.db,sourceSha:'2'.repeat(40)});
 assert.equal((await verifyAndReserveBranchPasskey({db:s.db,prepared,proof:proof(s,ch)})).ok,false);
 await s.db.query('UPDATE brain_runtime_control SET version=6 WHERE id=1');
 assert.equal((await submit(s,ch)).ok,false);
 await s.db.query('UPDATE brain_runtime_control SET version=5 WHERE id=1');
 await s.db.query('UPDATE brain_owner_passkeys SET revoked_at=now()');
 assert.equal((await submit(s,ch)).ok,false);assert.equal((await rows(s)).length,0);
});
test('concurrent assertion replay cannot reserve twice',async t=>{
 const s=await setup(t),ch=await begin(s),p=proof(s,ch);
 const results=await Promise.all([1,2].map(()=>verifyAndReserveBranchPasskey({db:s.db,prepared:s.prepared,proof:p})));
 assert.equal(results.filter(r=>r.ok).length,1);assert.equal((await rows(s)).length,1);
});
test('expired challenge and rolled-back signature counter cannot reserve',async t=>{
 const s=await setup(t),ch=await begin(s);
 await s.db.query('UPDATE brain_owner_passkeys SET sign_count=5');
 assert.equal((await submit(s,ch,{signCount:5})).ok,false);
 await s.db.query("UPDATE brain_owner_passkey_challenges SET created_at=now()-interval '6 minutes',expires_at=now()-interval '1 minute'");
 assert.equal((await submit(s,ch,{signCount:6})).ok,false);assert.equal((await rows(s)).length,0);
});

const execute=(s,ch,g,options={})=>runBranchPasskeyCanary({db:s.db,prepared:s.prepared,proof:proof(s,ch,options),appCredentials:APP,fetchImpl:g.fetchImpl,isEnabled:async()=>true});
test('valid mobile assertion executes existing commit/ref pipeline once, independently audits, and refuses replay',async t=>{
 const s=await setup(t),ch=await begin(s),g=github();
 const r=await execute(s,ch,g);assert.equal(r.ok,true);assert.equal(r.providerReadbackStatus,'matched');
 assert.equal(r.productionAccepted,false);assert.equal(g.posts('/git/commits'),1);assert.equal(g.posts('/git/refs'),1);
 assert.equal((await rows(s))[0].state,'completed');
 assert.equal((await execute(s,ch,g)).ok,false);
 assert.equal(g.posts('/git/refs'),1);
});
test('invalid assertion never obtains a provider token or mutates GitHub',async t=>{
 const s=await setup(t),ch=await begin(s),g=github();
 assert.equal((await execute(s,ch,g,{flags:1})).ok,false);
 assert.equal(g.calls.length,0);assert.equal((await rows(s)).length,0);
});
test('revoking the exact signing credential after reservation stops writes even with a different active credential',async t=>{
 const s=await setup(t),ch=await begin(s);
 await s.db.query("INSERT INTO brain_authority_grants(grant_id,objective_id,actor,operation,resource,policy_sha,expires_at) VALUES('owner-other-passkey-test','owner-other-passkey','michaeljwilliams0123','owner.passkey.enroll',$1,$2,now()+interval '1 hour')",['sha256:'+'a'.repeat(64),'b'.repeat(64)]);
 await s.db.query("INSERT INTO brain_owner_passkeys(credential_id,public_key_spki,label,enrollment_key,enrollment_fingerprint,enrolled_grant_id) VALUES($1,$2,'Other test','other-passkey-test',$3,'owner-other-passkey-test')",['other-credential-123456789',s.key.publicKey.export({format:'der',type:'spki'}).toString('base64url'),'f'.repeat(64)]);
 const g=github({onToken:async p=>{if(p.contents==='write')await s.db.query('UPDATE brain_owner_passkeys SET revoked_at=now() WHERE credential_id=$1',[s.credentialId]);}});
 assert.equal((await execute(s,ch,g)).ok,false);assert.equal(g.posts('/git/commits'),0);assert.equal(g.posts('/git/refs'),0);
});
test('lost ref acknowledgement holds the attempt, never retries, and existing reconciliation recovers it',async t=>{
 const s=await setup(t),ch=await begin(s),g=github({loseRefAck:true});
 const r=await execute(s,ch,g);assert.equal(r.ok,false);assert.equal(r.status,'reconcile-required');
 assert.equal(g.posts('/git/refs'),1);assert.equal((await execute(s,ch,g)).ok,false);
 const recovered=await canary.reconcileBranchCanary({db:s.db,prepared:s.prepared,grantId:ch.grantId,appCredentials:APP,fetchImpl:g.fetchImpl});
 assert.equal(recovered.providerReadbackStatus,'matched');assert.equal(g.posts('/git/refs'),1);
});

test('disabled mobile lane never reserves or requests a token',async t=>{
 const s=await setup(t),ch=await begin(s),g=github();
 const r=await runBranchPasskeyCanary({db:s.db,prepared:s.prepared,proof:proof(s,ch),appCredentials:APP,fetchImpl:g.fetchImpl});
 assert.equal(r.ok,false);assert.equal(g.calls.length,0);assert.equal((await rows(s)).length,0);
});
test('mobile kill switch revoked after token exchange prevents provider mutations',async t=>{
 const s=await setup(t),ch=await begin(s);let enabled=true;
 const g=github({onToken:async p=>{if(p.contents==='write')enabled=false;}});
 const r=await runBranchPasskeyCanary({db:s.db,prepared:s.prepared,proof:proof(s,ch),appCredentials:APP,fetchImpl:g.fetchImpl,isEnabled:async()=>enabled});
 assert.equal(r.ok,false);assert.equal(g.posts('/git/commits'),0);assert.equal(g.posts('/git/refs'),0);
});
