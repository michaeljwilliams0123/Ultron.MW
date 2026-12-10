import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,generateKeyPairSync,sign} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {prepareDisabledMergeEnrollment,submitDisabledMergeEnrollment} from '../../../cloud/hatchable/lib/standing-merge-enrollment.js';
const pair=generateKeyPairSync('ec',{namedCurve:'P-256'});
const credentialId=Buffer.from('fixture-owner-merge-credential').toString('base64url');
const pub=pair.publicKey.export({type:'spki',format:'der'}).toString('base64url');
function proposal(){
 const now=Date.now();
 return {schema:'ultron.merge-standing-policy.v1',policyId:'smp-db-fixture-001',policyVersion:1,ownerCredentialId:credentialId,repository:'michaeljwilliams0123/Ultron.MW',repositoryId:1424939667,branchRef:'refs/heads/main',operation:'github.pull_request.squash',delegateAppId:1234567,gateAppId:5765239,notBefore:new Date(now-10000).toISOString(),expiresAt:new Date(now+86400000).toISOString(),stopVersion:7,maxCostUsd:0,batch:[{prNumber:661,approvedBaseSha:'a'.repeat(40),inventoryDigest:'b'.repeat(64)}]};
}
async function setup(t){
 const db=new PGlite();t.after(()=>db.close());
 await db.exec('CREATE TABLE brain_owner_passkeys(credential_id text PRIMARY KEY,public_key_spki text NOT NULL,revoked_at timestamptz,sign_count bigint NOT NULL DEFAULT 0,last_used_at timestamptz); CREATE TABLE brain_runtime_control(id integer PRIMARY KEY,paused boolean,version integer); INSERT INTO brain_runtime_control VALUES(1,false,7)');
 await db.query('INSERT INTO brain_owner_passkeys(credential_id,public_key_spki,revoked_at) VALUES($1,$2,NULL)',[credentialId,pub]);
 await db.exec(await readFile(new URL('../../../cloud/hatchable/migrations/0058_disabled_merge_enrollment.sql',import.meta.url),'utf8'));
 await db.exec(await readFile(new URL('../../../cloud/hatchable/migrations/0055_standing_policy_challenges.sql',import.meta.url),'utf8'));
 if(!process.env.WAVE1I_RED)await db.transaction(async tx=>tx.exec(await readFile(new URL('./wave1i-policy-challenges.sql',import.meta.url),'utf8')));
 return db;
}
function proof(challenge,{origin='https://ultron-mw-cloud.hatchable.site',flags=5,counter=0}={}){
 const auth=Buffer.alloc(37);createHash('sha256').update('ultron-mw-cloud.hatchable.site').digest().copy(auth);auth[32]=flags;auth.writeUInt32BE(counter,33);
 const client=Buffer.from(JSON.stringify({type:'webauthn.get',challenge,origin,crossOrigin:false}));
 return {credentialId,authenticatorData:auth.toString('base64url'),clientDataJSON:client.toString('base64url'),signature:sign('sha256',Buffer.concat([auth,createHash('sha256').update(client).digest()]),pair.privateKey).toString('base64url')};
}
test('B01-B03 local PostgreSQL: real P256 proof persists exactly one disabled enrollment; concurrent replay denied',async t=>{
 const db=await setup(t),policy=proposal();
 const prepared=await prepareDisabledMergeEnrollment({db,policy});assert.equal(prepared.ok,true,prepared.reason);
 const args={db,policy,proof:proof(prepared.challenge)};
 const results=await Promise.all([submitDisabledMergeEnrollment(args),submitDisabledMergeEnrollment(args)]);
 assert.equal(results.filter(r=>r.ok).length,1);
 for(const r of results)assert.equal(r.authorizesMerge,false);
 const rows=(await db.query('SELECT enabled,policy_sha256 FROM brain_standing_merge_policies')).rows;
 assert.equal(rows.length,1);assert.equal(rows[0].enabled,false);assert.equal(rows[0].policy_sha256,prepared.policyDigest);
 await assert.rejects(db.exec("UPDATE brain_standing_merge_policies SET policy_json = jsonb_build_object('tampered',true)"),/merge-enrollment-immutable/);
 await assert.rejects(db.exec('DELETE FROM brain_standing_merge_policies'),/merge-enrollment-immutable/);
 await assert.rejects(db.exec('UPDATE brain_standing_merge_policies SET enabled=true'),/merge-enrollment-immutable/);
});
test('B02/B04 wrong origin, missing UV, tampered scope, stopped or revoked runtime cannot persist policy',async t=>{
 const db=await setup(t),policy=proposal(),p=await prepareDisabledMergeEnrollment({db,policy});assert.equal(p.ok,true,p.reason);
 for(const candidate of [proof(p.challenge,{origin:'https://example.com'}),proof(p.challenge,{flags:1}),proof('a'.repeat(43))])assert.equal((await submitDisabledMergeEnrollment({db,policy,proof:candidate})).ok,false);
 assert.equal((await submitDisabledMergeEnrollment({db,policy:{...policy,delegateAppId:1234568},proof:proof(p.challenge)})).ok,false);
 await db.exec('UPDATE brain_runtime_control SET paused=true');
 assert.equal((await submitDisabledMergeEnrollment({db,policy,proof:proof(p.challenge)})).ok,false);
 await db.exec('UPDATE brain_runtime_control SET paused=false; UPDATE brain_owner_passkeys SET revoked_at=now()');
 assert.equal((await submitDisabledMergeEnrollment({db,policy,proof:proof(p.challenge)})).ok,false);
 assert.equal((await db.query('SELECT count(*) AS n FROM brain_standing_merge_policies')).rows[0].n,0);
});

test('B02 authenticators with counters cannot replay a counter across different merge enrollment challenges',async t=>{
 const db=await setup(t),first=proposal(),second={...first,policyId:'smp-db-fixture-002',policyVersion:2};
 const a=await prepareDisabledMergeEnrollment({db,policy:first}),b=await prepareDisabledMergeEnrollment({db,policy:second});
 assert.equal(a.ok,true);assert.equal(b.ok,true);
 assert.notEqual(a.challenge,b.challenge);
 assert.equal((await submitDisabledMergeEnrollment({db,policy:first,proof:proof(a.challenge,{counter:1})})).ok,true);
 assert.equal((await submitDisabledMergeEnrollment({db,policy:second,proof:proof(b.challenge,{counter:1})})).ok,false);
 assert.equal((await submitDisabledMergeEnrollment({db,policy:second,proof:proof(b.challenge,{counter:2})})).ok,true);
 const row=(await db.query('SELECT sign_count FROM brain_owner_passkeys')).rows[0];
 assert.equal(Number(row.sign_count),2);
});

test('one physical challenge store preserves independent domains and original constraints',async t=>{
 const db=await setup(t),hash='a'.repeat(64);
 const release="INSERT INTO brain_standing_policy_challenges(policy_id,policy_sha256,credential_id,policy_version,stop_version,expires_at) VALUES($1,$2,$3,$4,7,clock_timestamp()+interval '4 minutes')";
 const merge="INSERT INTO brain_merge_policy_challenges(policy_id,policy_sha256,nonce,credential_id,policy_version,stop_version,expires_at) VALUES($1,$2,$3,$4,1,7,clock_timestamp()+interval '4 minutes')";
 const q=async(sql,args=[]) => (await db.query(sql,args)).rows;
 const n=await q("SELECT count(*) AS n FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE' AND table_name LIKE 'brain_%policy_challenges'");
 assert.equal(Number(n[0].n),1);
 await q(release,['srp-test-release1',hash,credentialId,1]);
 await q(merge,['smp-test-merge001',hash,'nonce-1',credentialId]);
 await q(merge,['smp-test-merge002',hash,'nonce-2',credentialId]);
 await assert.rejects(q(release,['srp-test-release2',hash,credentialId,2]),/unique/);
 await assert.rejects(q(merge,['smp-test-merge003',hash,'nonce-1',credentialId]),/unique/);
 await assert.rejects(q(release,['srp-test-release3','b'.repeat(64),credentialId,2147483648]),/out of range/);
 await assert.rejects(q(release,['smp-test-wrong001','c'.repeat(64),credentialId,1]),/check/);
 await assert.rejects(q(merge,['srp-test-wrong001','d'.repeat(64),'nonce-3',credentialId]),/check/);
 assert.equal((await q('SELECT policy_id FROM brain_standing_policy_challenges')).length,1);
 assert.equal((await q('SELECT policy_id FROM brain_merge_policy_challenges')).length,2);
 // The original merge-policy FK must not accept a release challenge.
 await assert.rejects(q("INSERT INTO brain_standing_merge_policies(policy_id,policy_version,policy_sha256,owner_credential_id,stop_version,delegate_app_id,policy_json,proof_sha256,enabled) VALUES($1,1,$2,$3,7,1234567,'{}',$2,false)",['srp-test-release1',hash,credentialId]),/check/);
 const consumed=await q("UPDATE brain_standing_policy_challenges SET used_at=clock_timestamp() WHERE policy_id=$1 AND used_at IS NULL RETURNING policy_id",['srp-test-release1']);
 assert.equal(consumed.length,1);
 assert.equal((await q("UPDATE brain_standing_policy_challenges SET used_at=clock_timestamp() WHERE policy_id=$1 AND used_at IS NULL RETURNING policy_id",['srp-test-release1'])).length,0);
});
