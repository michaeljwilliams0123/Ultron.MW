import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {webcrypto,createHash,generateKeyPairSync} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
import {prepareRoutineMergePolicy} from '../cloud/hatchable/lib/standing-merge-policy.js';
import {activateRoutineMergePolicy,executeRoutineStandingMerge,executeNativeRoutineStandingMerge,hasStandingMergeProtection,reconcileRoutineStandingMerge} from '../cloud/hatchable/lib/standing-merge-runtime.js';

const REPO='michaeljwilliams0123/Ultron.MW',REPO_ID=1424939667;
const sha=c=>c.repeat(40),digest=s=>createHash('sha256').update(s).digest('hex');
const HEAD=sha('a'),BASE=sha('b'),TREE=sha('c'),BEFORE=sha('d'),MERGED=sha('e');
const repo={id:REPO_ID,full_name:REPO},credential='owner-test-credential-001';
const time=ms=>new Date(Date.now()+ms).toISOString();
async function setup({unlimited=false}={}){
 const db=new PGlite();
 await db.exec(`CREATE SCHEMA migration_archive; CREATE ROLE ultron_cutover_archive_reader;
 CREATE TABLE brain_owner_passkeys(credential_id text PRIMARY KEY,revoked_at timestamptz);
 CREATE TABLE brain_authority_grants(grant_id text PRIMARY KEY,objective_id text,actor text,operation text,resource text,policy_sha text,expires_at timestamptz,created_at timestamptz DEFAULT now());
 CREATE TABLE brain_owner_autonomy_profile(id int PRIMARY KEY,owner text,preset text,version bigint,max_paid_cents int,allowed_operations jsonb);
 CREATE TABLE brain_runtime_control(id int PRIMARY KEY,paused boolean,version bigint);
 INSERT INTO brain_owner_passkeys VALUES ('${credential}',NULL);
 INSERT INTO brain_owner_autonomy_profile VALUES (1,'michaeljwilliams0123','release',16,0,'["pr.squash.merge"]');
 INSERT INTO brain_runtime_control VALUES (1,false,11);`);
 await db.exec(await readFile(new URL('../cloudflare/edge-shield/sql/delegated-standing-state.sql',import.meta.url),'utf8'));
 const key=await webcrypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify']);
 const publicJwk=await webcrypto.subtle.exportKey('jwk',key.publicKey);
 const policy={schema:'ultron.merge-standing-policy.v2',policyId:'smp-routine-test-001',policyVersion:1,ownerCredentialId:credential,
  repository:REPO,repositoryId:REPO_ID,branchRef:'refs/heads/main',operation:'github.pull_request.squash',
  delegateAppId:5633654,gateAppId:5765239,notBefore:time(-60000),expiresAt:unlimited?null:time(86400000),stopVersion:11,
  profileVersion:16,maxCostUsd:0,maxRiskTier:2,dailyMergeLimit:unlimited?null:2};
 const prepared=prepareRoutineMergePolicy(policy);
 assert.equal(prepared.ok,true);
 const payload=JSON.stringify({schema:'ultron.security-grant.v1',issuer:'ultron-owner-authority',audience:'ultron-cloud-brain',
  authorizedBy:'michaeljwilliams0123',grantId:'test-owner-grant-001',...prepared.request,notBefore:time(-30000),expiresAt:time(240000)});
 const signature=Buffer.from(await webcrypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},key.privateKey,new TextEncoder().encode(payload))).toString('base64url');
 return {db,publicJwk,policy,envelope:{payload,signature}};
}
const protect={required_status_checks:{strict:true,checks:[{context:'test',app_id:15368},{context:'ultron/council-7of7',app_id:5765239}]},enforce_admins:{enabled:true}};
function fixture({loseAck=false,missingGate=false,staleAfterReserve=false}={}){
 let merged=false,calls=0,prReads=0;
 const checks=['test','fixed-comparison','reef-runtime-probe','attested-receipt'].map((name,i)=>({id:101+i,name,head_sha:HEAD,app:{id:15368},status:'completed',conclusion:'success',
  started_at:time(-100000),completed_at:time(-60000),details_url:'https://github.com/'+REPO+'/actions/runs/'+(i===2?12:11)+'/job/'+(101+i)}));
 const shadow=JSON.stringify({schema:'ultron.council-adaptive-shadow.v1',policyVersion:3,mode:'shadow',authorizesMerge:false,sourceSha:HEAD,baseSha:BASE,prNumber:42,riskTier:0,riskName:'administrative',requiredCount:4,paidSpendAuthorizedUsd:0,approvedCount:7,decision:'eligible',reason:'shadow-quorum-satisfied',nonApprovals:[],unavailableModels:[]});
 const active=JSON.stringify({schema:'ultron.council-adaptive-decision.v1',policyVersion:3,mode:'active',authorizesMerge:true,sourceSha:HEAD,baseSha:BASE,prNumber:42,shadowDigest:digest(shadow)});
 checks.push({id:201,name:'ultron/council-7of7',head_sha:HEAD,app:{id:5765239,slug:'ultron-council-gate'},status:'completed',conclusion:'success',
  started_at:time(-50000),completed_at:time(-40000),output:{title:'Adaptive Council v3 decision on exact head',summary:[
   ['PR','#42'],['Head',HEAD],['Adaptive shadow',shadow],['Adaptive shadow SHA-256',digest(shadow)],['Decision','accepted-adaptive'],
   ['Security-sensitive paths','none'],['Role approvals','7/7'],['Held roles','none'],['Model hold/unavailable','none'],
   ['Adaptive active',active],['Adaptive active SHA-256',digest(active)]].map(([k,v])=>'**'+k+':** '+v).join('\n')}});
 const read=async path=>{
  if(path==='/pulls/42'){prReads++;return {number:42,state:merged?'closed':'open',merged,draft:false,mergeable:true,mergeable_state:'clean',changed_files:1,
   head:{sha:staleAfterReserve&&prReads>3?sha('f'):HEAD,repo},base:{ref:'main',sha:BASE,repo},merge_commit_sha:merged?MERGED:null};}
  if(path==='/git/ref/heads/main')return {ref:'refs/heads/main',object:{type:'commit',sha:merged?MERGED:BASE}};
  if(path==='/compare/'+BASE+'...'+HEAD)return {status:'ahead',behind_by:0,ahead_by:1,merge_base_commit:{sha:BASE}};
  if(path==='/git/commits/'+BASE)return {sha:BASE,tree:{sha:BEFORE}};
  if(path==='/git/commits/'+HEAD)return {sha:HEAD,tree:{sha:TREE}};
  if(path==='/git/commits/'+MERGED)return {sha:MERGED,tree:{sha:TREE},parents:[{sha:BASE}]};
  if(path==='/git/trees/'+BEFORE+'?recursive=1')return {sha:BEFORE,truncated:false,tree:[{path:'README.md',type:'blob',mode:'100644',sha:sha('1')}]};
  if(path==='/git/trees/'+TREE+'?recursive=1')return {sha:TREE,truncated:false,tree:[{path:'README.md',type:'blob',mode:'100644',sha:sha('2')}]};
  if(path==='/pulls/42/files?per_page=100')return [{filename:'README.md',status:'modified'}];
  if(path==='/commits/'+HEAD+'/check-runs?filter=all&per_page=100')return {check_runs:checks,total_count:checks.length};
  const m=/^\/actions\/runs\/(11|12)(.*)$/.exec(path);
  if(m){
   const runId=Number(m[1]),reef=runId===12;
   if(!m[2])return {id:runId,workflow_id:reef?414195978:388875616,repository:repo,head_repository:repo,head_sha:HEAD,event:'pull_request',status:'completed',conclusion:'success',run_attempt:1};
   const jobs=checks.filter(x=>x.id<200&&(x.name==='reef-runtime-probe')===reef).map(x=>({id:x.id,name:x.name,run_id:runId,run_attempt:1,head_sha:HEAD,
    check_run_url:'https://api.github.com/repos/'+REPO+'/check-runs/'+x.id,status:'completed',conclusion:'success'}));
   return {jobs,total_count:jobs.length};
  }
  throw Error('unexpected: '+path);
 };
 return {read,readProtection:async()=>missingGate?{required_status_checks:{strict:true,checks:[{context:'test',app_id:15368}]},enforce_admins:{enabled:true}}:protect,
  readActor:async()=>({source:'github-installation-token-readback',verified:true,appId:5633654,repositoryId:REPO_ID,installationId:123,permissions:{metadata:'read',contents:'write'},expiresAt:time(3000000)}),
  merge:async body=>{assert.deepEqual(body,{prNumber:42,sha:HEAD,merge_method:'squash'});calls++;merged=true;if(loseAck)throw Error('lost ACK');},calls:()=>calls};
}
test('routine proposal is inert, capped, future-PR scoped',()=>{
 assert.equal(hasStandingMergeProtection(protect),true);
 assert.equal(hasStandingMergeProtection({required_status_checks:{strict:true,checks:[{context:'test',app_id:15368}]},enforce_admins:{enabled:true}}),false);
});
test('signed activation, replay and zero-spend/stop fencing; no native gate means no execution',async()=>{
 const f=await setup();try{
  assert.equal((await activateRoutineMergePolicy({...f,envelope:{...f.envelope,signature:'x'}})).ok,false);
  assert.equal((await activateRoutineMergePolicy({...f,policy:{...f.policy,maxCostUsd:1}})).ok,false);
  assert.equal((await activateRoutineMergePolicy(f)).ok,true);
  assert.equal((await activateRoutineMergePolicy(f)).ok,false);
  const transport=fixture({missingGate:true});
  const result=await executeRoutineStandingMerge({...f,...transport,activationId:f.policy.policyId,prNumber:42});
  assert.equal(result.reason,'native-protection-or-actor-unverified');assert.equal(transport.calls(),0);
  await f.db.query('UPDATE brain_runtime_control SET paused=true,version=12');
  assert.equal((await executeRoutineStandingMerge({...f,...fixture(),activationId:f.policy.policyId,prNumber:42})).reason,'no-active-signed-policy');
 }finally{await f.db.close();}
});
test('exact independent evidence triggers one squash; lost acknowledgement reconciles, no replay',async()=>{
 const f=await setup();try{
  assert.equal((await activateRoutineMergePolicy(f)).ok,true);
  const transport=fixture({loseAck:true});
  const result=await executeRoutineStandingMerge({...f,...transport,activationId:f.policy.policyId,prNumber:42});
  assert.deepEqual(result,{ok:true,status:'committed',leaseId:result.leaseId,mergeCommitSha:MERGED});
  assert.equal(transport.calls(),1);
  const row=(await f.db.query('SELECT status,merge_commit_sha,dispatch_started_at FROM merge_queue_leases')).rows[0];
  assert.equal(row.status,'committed');assert.equal(row.merge_commit_sha,MERGED);assert.ok(row.dispatch_started_at);
  assert.equal((await executeRoutineStandingMerge({...f,...fixture(),activationId:f.policy.policyId,prNumber:42})).ok,false);
 }finally{await f.db.close();}
});
test('revocation and stale evidence deny provider writes',async()=>{
 const f=await setup();try{
  assert.equal((await activateRoutineMergePolicy(f)).ok,true);
  const transport=fixture({staleAfterReserve:true});
  const result=await executeRoutineStandingMerge({...f,...transport,activationId:f.policy.policyId,prNumber:42});
  assert.equal(result.reason,'evidence-or-authority-superseded');assert.equal(transport.calls(),0);
  await f.db.query("INSERT INTO delegated_enrollment_revocations(revocation_id,activation_id,revoked_by,reason) VALUES ('rev-test',$1,'owner:michaeljwilliams0123','test')",[f.policy.policyId]);
  assert.equal((await executeRoutineStandingMerge({...f,...fixture(),activationId:f.policy.policyId,prNumber:42})).reason,'no-active-signed-policy');
 }finally{await f.db.close();}
});

test('native transport downscopes two tokens and sends protected squash with no bypass parameter',async()=>{
 const f=await setup();try{
  assert.equal((await activateRoutineMergePolicy(f)).ok,true);
  const base=fixture();
  const root='/repos/'+REPO, requests=[];
  const {privateKey}=generateKeyPairSync('rsa',{modulusLength:2048,privateKeyEncoding:{type:'pkcs8',format:'pem'},publicKeyEncoding:{type:'spki',format:'pem'}});
  const fetchImpl=async(url,options)=>{
   const path=url.slice('https://api.github.com'.length), method=options.method, auth=options.headers.Authorization;
   const json=body=>({ok:true,status:200,json:async()=>body});
   requests.push({path,method});
   if(path==='/app')return json({id:5633654,slug:'ultron-coordinator'});
   if(path===root+'/installation')return json({id:987,app_id:5633654,suspended_at:null});
   if(path==='/app/installations/987/access_tokens'){
    const body=JSON.parse(options.body);assert.deepEqual(body.repository_ids,[REPO_ID]);
    const write=body.permissions.contents==='write';
    assert.deepEqual(body.permissions,write?{metadata:'read',contents:'write'}:{metadata:'read',contents:'read',pull_requests:'read',checks:'read',actions:'read'});
    return json({token:write?'mock-writer':'mock-reader',permissions:body.permissions,expires_at:time(3000000)});
   }
   if(path==='/installation/repositories?per_page=100')return json({total_count:1,repositories:[repo]});
   if(path===root+'/branches/main/protection'){assert.equal(auth,'Bearer mock-protection');return json(protect);}
   if(path===root+'/pulls/42/merge'){
    assert.equal(auth,'Bearer mock-writer');assert.equal(method,'PUT');
    const body=JSON.parse(options.body);assert.deepEqual(body,{sha:HEAD,merge_method:'squash'});
    await base.merge({prNumber:42,...body});return json({merged:true,sha:MERGED});
   }
   assert.equal(auth,'Bearer mock-reader');assert.equal(method,'GET');return json(await base.read(path.slice(root.length)));
  };
  const result=await executeNativeRoutineStandingMerge({...f,activationId:f.policy.policyId,prNumber:42,
   appPrivateKey:privateKey,protectionReadToken:'mock-protection',fetchImpl});
  assert.equal(result.ok,true);assert.equal(base.calls(),1);
  assert.equal(requests.filter(x=>x.path.endsWith('/merge')).length,1);
 }finally{await f.db.close();}
});

test('indefinite standing policy has no daily cap: ordinal 12 is admitted, and remains revocable',async()=>{
 const f=await setup({unlimited:true});try{
  const p=prepareRoutineMergePolicy(f.policy);
  assert.equal(p.policy.expiresAt,null);assert.equal(p.policy.dailyMergeLimit,null);
  assert.equal(prepareRoutineMergePolicy(f.policy,{now:Date.now()+100*365*86400000}).ok,true);
  assert.notEqual(prepareRoutineMergePolicy({...f.policy,dailyMergeLimit:10}).digest,p.digest);
  assert.equal(prepareRoutineMergePolicy({...f.policy,expiresAt:undefined}).ok,false);
  assert.equal((await activateRoutineMergePolicy(f)).ok,true);
  const record=(await f.db.query('SELECT expires_at,daily_merge_limit FROM delegated_enrollment_activations')).rows[0];
  assert.deepEqual(record,{expires_at:null,daily_merge_limit:null});
  // Historical attempts still count in the audit ledger, but do not gate this policy.
  await f.db.query(`INSERT INTO merge_queue_leases(lease_id,repo,pr_number,head_sha,base_sha,activation_id,idempotency_key,status,daily_sequence_no,lease_expires_at)
   SELECT 'prior-'||i,$2,100+i,$3,$4,$1,'prior-key-'||i,'aborted',i,clock_timestamp()+interval '1 minute' FROM generate_series(1,11) i`,
   [f.policy.policyId,REPO,HEAD,BASE]);
  const transport=fixture();
  const result=await executeRoutineStandingMerge({...f,...transport,activationId:f.policy.policyId,prNumber:42});
  assert.equal(result.ok,true);assert.equal(transport.calls(),1);
  assert.equal((await f.db.query("SELECT daily_sequence_no FROM merge_queue_leases WHERE status='committed'")).rows[0].daily_sequence_no,12);
  await f.db.query('UPDATE brain_runtime_control SET paused=true,version=12');
  assert.equal((await executeRoutineStandingMerge({...f,...fixture(),activationId:f.policy.policyId,prNumber:42})).reason,'no-active-signed-policy');
 }finally{await f.db.close();}
});
