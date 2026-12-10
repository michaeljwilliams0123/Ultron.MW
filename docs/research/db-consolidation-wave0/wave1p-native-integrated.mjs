// Research only. Native PostgreSQL, synthetic credentials, no provider call.
import assert from 'node:assert/strict';
import {readFile,readdir,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID,generateKeyPairSync,createHash,sign} from 'node:crypto';
import EmbeddedPostgres from 'embedded-postgres';
import {exerciseHfStore} from './wave1p-native-checks.mjs';
import {exerciseTypedEvidence} from './wave1o-native-checks.mjs';
import {exerciseMcpLedgers} from './wave1n-mcp-ledger-checks.mjs';
import {exerciseBrowser} from './wave1m-browser-native-checks.mjs';
import {exerciseComposio} from './wave1l-composio-native-checks.mjs';
import {exerciseCouncil} from './wave1k-council-native-checks.mjs';
import {exerciseOmniEvidence} from './wave1j-omni-checks.mjs';
import {prepareStandingPolicy,enrollStandingPolicy} from '../../../cloud/hatchable/lib/standing-release-policy.js';
import {prepareDisabledMergeEnrollment,submitDisabledMergeEnrollment} from '../../../cloud/hatchable/lib/standing-merge-enrollment.js';
const temp=await mkdtemp(join(tmpdir(),'ultron-wave1i-'));
const pg=new EmbeddedPostgres({databaseDir:join(temp,'db'),user:'postgres',password:randomUUID(),port:55432,persistent:false,postgresFlags:['-c','listen_addresses=127.0.0.1','-c','unix_socket_directories='+temp],onLog:()=>{}});
const clients=[];let started=false,passed=0;
const pair=generateKeyPairSync('ec',{namedCurve:'P-256'});
const credentialId=Buffer.from('synthetic-wave1i-owner-credential').toString('base64url');
const pub=pair.publicKey.export({type:'spki',format:'der'}).toString('base64url');
function proof(challenge, counter=0){
 const auth=Buffer.alloc(37);createHash('sha256').update('ultron-mw-cloud.hatchable.site').digest().copy(auth);auth[32]=5;auth.writeUInt32BE(counter,33);
 const client=Buffer.from(JSON.stringify({type:'webauthn.get',challenge,origin:'https://ultron-mw-cloud.hatchable.site',crossOrigin:false}));
 return {credentialId,authenticatorData:auth.toString('base64url'),clientDataJSON:client.toString('base64url'),signature:sign('sha256',Buffer.concat([auth,createHash('sha256').update(client).digest()]),pair.privateKey).toString('base64url')};
}
const load=p=>readFile(new URL(p,import.meta.url),'utf8');
async function connect(){const c=pg.getPgClient('postgres','127.0.0.1');await c.connect();clients.push(c);return c;}
async function check(name,fn){await fn();passed++;console.log('PASS '+name);}
try{
 await pg.initialise();await pg.start();started=true;
 const db=await connect(),q=async(s,p=[]) => (await db.query(s,p)).rows;
 const version=(await q("SELECT current_setting('server_version') AS v"))[0].v;assert.match(version,/^16\.16(?:\s|$)/);
 const root=new URL('../../../cloud/hatchable/migrations/',import.meta.url);
 const all=(await readdir(root)).filter(n=>/^\d{4}_.*\.sql$/.test(n)).sort();
 const historical=all.filter(n=>Number(n.slice(0,4))<=59);assert.equal(historical.length,62);
 for(const f of historical)await db.query(await readFile(new URL(f,root),'utf8'));
 const count=async()=>Number((await q("SELECT count(*) AS n FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE'"))[0].n);
 assert.equal(await count(),67);
 async function apply(sql){await db.query('BEGIN');try{await db.query(sql);await db.query('COMMIT');}catch(e){await db.query('ROLLBACK');throw e;}}
 for(const f of ['wave1b-receipts-prototype.sql','wave1-prototype.sql','wave1b-events-prototype.sql','wave1h-dispatch-replay-prototype.sql'])await apply(await load('./'+f));
 assert.equal(await count(),61);
 await q("INSERT INTO brain_authority_grants(grant_id,objective_id,actor,operation,resource,policy_sha,expires_at) VALUES('synthetic-enroll-grant','synthetic-objective','mcp:ultron','owner.passkey.enroll','synthetic-resource',$1,now()+interval '1 hour')",['a'.repeat(64)]);
 await q("INSERT INTO brain_owner_passkeys(credential_id,public_key_spki,label,enrollment_key,enrollment_fingerprint,enrolled_grant_id) VALUES($1,$2,'Synthetic','synthetic-fixture',$3,'synthetic-enroll-grant')",[credentialId,pub,'b'.repeat(64)]);
 const policyArgs={db,credentialId,maxReleases:1,days:1,enabled:false};
 const pending=await prepareStandingPolicy(policyArgs);assert.equal(pending.ok,true,pending.reason);
 const stop=Number((await q('SELECT version FROM brain_runtime_control WHERE id=1'))[0].version);
 const now=Date.now(),merge={schema:'ultron.merge-standing-policy.v1',policyId:'smp-native-fixture001',policyVersion:1,ownerCredentialId:credentialId,repository:'michaeljwilliams0123/Ultron.MW',repositoryId:1424939667,branchRef:'refs/heads/main',operation:'github.pull_request.squash',delegateAppId:1234567,gateAppId:5765239,notBefore:new Date(now-10000).toISOString(),expiresAt:new Date(now+86400000).toISOString(),stopVersion:stop,maxCostUsd:0,batch:[{prNumber:661,approvedBaseSha:'a'.repeat(40),inventoryDigest:'b'.repeat(64)}]};
 const m=await prepareDisabledMergeEnrollment({db,policy:merge});assert.equal(m.ok,true,m.reason);
 const snapshot=async()=>[await q('SELECT * FROM brain_standing_policy_challenges ORDER BY policy_id'),await q('SELECT * FROM brain_merge_policy_challenges ORDER BY policy_id')];
 const original=await snapshot(),migration=await load('./wave1i-policy-challenges.sql');
 await check('native rollback preserves both pre-cutover challenge records',async()=>{
  await db.query('BEGIN');try{await db.query(migration);}finally{await db.query('ROLLBACK');}
  assert.equal(await count(),61);assert.deepEqual(await snapshot(),original);
 });
 await check('native cutover retains both pending signed challenges and removes one physical table',async()=>{
  await apply(migration);assert.equal(await count(),60);assert.deepEqual(await snapshot(),original);
 });
 await check('native omni evidence writes, rollback, immutable rows and isolation',async()=>{await exerciseOmniEvidence({query:(...a)=>db.query(...a),exec:s=>db.query(s)},apply);assert.equal(await count(),59);});
 const workers=await Promise.all(Array.from({length:16},connect));
 await check('native council migration preserves rows and sequences, rolls back and admits one of 16 concurrent writes per domain',async()=>{await exerciseCouncil(db,apply,workers);assert.equal(await count(),58);});
 await check('native Composio cutover preserves session and receipt rows, FK, rollback and one of 16 reservations',async()=>{await exerciseComposio(db,apply,workers);assert.equal(await count(),57);});
 await check('native browser evidence preserves receipts, exactly-once effects, denied identities and uncertain acknowledgement',async()=>{await exerciseBrowser(db,apply,workers);assert.equal(await count(),56);});
 await check('16 real release-enrollment CTEs admit exactly one valid P256 proof',async()=>{
  const results=await Promise.all(workers.map(db=>enrollStandingPolicy({db,policy:pending.policy,passkeyProof:proof(pending.challenge),enabled:false})));
  assert.equal(results.filter(r=>r.ok).length,1,JSON.stringify(results));
  assert.equal((await q('SELECT enabled FROM brain_standing_release_policies WHERE policy_id=$1',[pending.policy.policyId]))[0].enabled,false);
 });
 await check('16 real merge-enrollment CTEs admit one disabled receipt, never merge authority',async()=>{
  const results=await Promise.all(workers.map(db=>submitDisabledMergeEnrollment({db,policy:merge,proof:proof(m.challenge,1)})));
  assert.equal(results.filter(r=>r.ok).length,1,JSON.stringify(results));
  assert.ok(results.every(r=>r.authorizesMerge===false));
  assert.equal((await q('SELECT enabled FROM brain_standing_merge_policies WHERE policy_id=$1',[merge.policyId]))[0].enabled,false);
  await assert.rejects(q('UPDATE brain_standing_merge_policies SET enabled=true WHERE policy_id=$1',[merge.policyId]),/merge-enrollment-immutable/);
 });
 await check('native MCP ledger parity, 16-client local/provider CTE races and unresolved target fence',async()=>{await exerciseMcpLedgers(db,apply,workers);assert.equal(await count(),55);});
 await check('typed evidence 3-to-1 parity, exact CTE races, immutable denial and FK',async()=>{await exerciseTypedEvidence(db,apply,workers);assert.equal(await count(),53);});
 await check('HF cache and receipt store parity, lease fences and 16-client races',async()=>{await exerciseHfStore(db,apply,workers);assert.equal(await count(),52);});
 await check('four pending migrations execute on integrated fifteen-reduction schema',async()=>{
  const rest=all.filter(n=>/^006[0-3]_/.test(n));assert.equal(rest.length,4);for(const f of rest)await apply(await readFile(new URL(f,root),'utf8'));
  assert.equal(await count(),58);
 });
 console.log(JSON.stringify({passed,version,independentClients:16,historical:62,physicalBefore:67,physicalAfter:52,projected:58,production:false}));
}finally{
 await Promise.allSettled(clients.map(c=>c.end()));if(started)await pg.stop();await rm(temp,{recursive:true,force:true});
}
