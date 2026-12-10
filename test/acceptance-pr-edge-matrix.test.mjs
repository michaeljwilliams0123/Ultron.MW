import test from 'node:test';
import assert from 'node:assert/strict';
import {matrix, matrix4096, sha256} from './helpers/matrix-harness.mjs';
import {normalizeDeploymentReceiptRequest, deploymentReceiptResource} from '../cloud/hatchable/lib/deployment-release-receipt/read.js';
import {readdirSync, readFileSync} from 'node:fs';
import {join} from 'node:path';
import {PGlite} from '@electric-sql/pglite';
import {canonicalJson} from '../src/verification/canonical_json.mjs';
import {assertOwnerConfirmedPlanOnly} from '../src/providers/chatgpt-plan-only-policy.mjs';
import {invokeChatgptPlan} from '../src/providers/openai-chatgpt-plan.mjs';

// Unique regression & edge-case vectors distilled from open PRs (#736, #731, #730, #735, #734)
// and verified against main without live inference, network, or paid APIs.
const HOUR=3600000;
const BASE_NOW=Date.parse('2026-12-09T12:00:00.000Z');


test('4096 #736-inspired plan-only confirmation boundary vectors (subject/host/limit/clock)',()=>{
 const subjects=['usr_owner','usr_other',''];
 const hostIds=['host_alpha','host_beta',undefined];
 const clientIds=['oaiapp_ultron','oaiapp_other'];
 const limitCases=[
  [false,99],[false,1],[false,50],[false,100],
  [false,0],[true,99],[null,99],[false,99.5]
 ];
 const timeOffsets=[0,-1,-24*HOUR,-24*HOUR-1,5*60000,5*60000+1,'invalid',''];
 // 3 * 3 * 2 * 8 * 8 = 1152; add 4th-axis expansion via 4x modes -> use 8x8x8x8 = 4096
 const credCases=[
  ['chatgpt-plan-oauth','usr_owner','host_alpha','oaiapp_ultron'],
  ['chatgpt-plan-oauth','usr_other','host_alpha','oaiapp_ultron'],
  ['chatgpt-plan-oauth','usr_owner','host_beta','oaiapp_ultron'],
  ['chatgpt-plan-oauth','usr_owner','host_alpha','oaiapp_other'],
  ['api-key','usr_owner','host_alpha','oaiapp_ultron'],
  ['chatgpt-plan-oauth','','host_alpha','oaiapp_ultron'],
  ['chatgpt-plan-oauth','usr_owner',undefined,'oaiapp_ultron'],
  null
 ];
 const confKinds=['owner-confirmed-plan-only-settings','other-kind','owner-confirmed-plan-only-settings','owner-confirmed-plan-only-settings',
  'owner-confirmed-plan-only-settings','owner-confirmed-plan-only-settings','owner-confirmed-plan-only-settings','owner-confirmed-plan-only-settings'];
 const hostPairs=[
  ['host_alpha','oaiapp_ultron'],['host_alpha','oaiapp_ultron'],['host_beta','oaiapp_ultron'],['host_alpha','oaiapp_other'],
  ['host_alpha','oaiapp_ultron'],['host_alpha','oaiapp_ultron'],['host_alpha','oaiapp_ultron'],[undefined,'oaiapp_ultron']
 ];
 matrix4096([credCases,limitCases,timeOffsets,hostPairs],([credTuple,[creditsEnabled,limitPct],offset,confPair],i)=>{
  const cred=credTuple===null?null:{
   kind:credTuple[0],subject:credTuple[1],ext_agent_host_id:credTuple[2],client_id:credTuple[3]
  };
  const confirmedAt=typeof offset==='number'?new Date(BASE_NOW+offset).toISOString():offset;
  const conf={
   kind:confKinds[i%confKinds.length],
   subject:'usr_owner',
   hostId:confPair[0],
   clientId:confPair[1],
   appCreditsEnabled:creditsEnabled,
   appLimitPercent:limitPct,
   confirmedAt
  };
  const validCred=cred!==null&&cred.kind==='chatgpt-plan-oauth';
  const validConf=conf.kind==='owner-confirmed-plan-only-settings'
   &&validCred
   &&conf.clientId===cred.client_id
   &&conf.hostId===cred.ext_agent_host_id
   &&conf.subject===cred.subject
   &&Number.isInteger(conf.appLimitPercent)
   &&conf.appLimitPercent>=1&&conf.appLimitPercent<100
   &&conf.appCreditsEnabled===false;
  const parsed=Date.parse(conf.confirmedAt||'');
  const validTime=Number.isFinite(parsed)&&parsed<=BASE_NOW+5*60000&&BASE_NOW-parsed<=24*HOUR;
  if(validConf&&validTime){
   assert.equal(assertOwnerConfirmedPlanOnly(cred,conf,{now:BASE_NOW}),true);
  }else{
   assert.throws(()=>assertOwnerConfirmedPlanOnly(cred,conf,{now:BASE_NOW}),/chatgpt-plan-only-settings-not-confirmed/);
  }
 });
});

test('#736-inspired High-effort two-phase clock expiration & prompt/effort fail-closed boundaries',async()=>{
 const makeCred=(expiresIn=3600,savedAt=new Date(BASE_NOW).toISOString())=>({
  kind:'chatgpt-plan-oauth',
  issuer:'https://auth.openai.com',
  subject:'usr_owner',
  ext_agent_host_id:'host_alpha',
  client_id:'oaiapp_ultron',
  scope:'chatgpt.tokens.use.direct resource.invoke',
  access_token:'tok_'+'a'.repeat(32),
  expires_in:expiresIn,
  saved_at:savedAt
 });
 const makeConf=(confirmedAt)=>({
  kind:'owner-confirmed-plan-only-settings',
  subject:'usr_owner',
  hostId:'host_alpha',
  clientId:'oaiapp_ultron',
  appCreditsEnabled:false,
  appLimitPercent:99,
  confirmedAt
 });
 // Case A: confirmedAt valid at t0 (24h - 1ms ago), expires +2ms later during /models lookup
 {
  const calls=[];
  let tick=0;
  const clock=()=>{tick++;return BASE_NOW+(tick===1?0:2);};
  const fetchImpl=async(url)=>{
   calls.push(url);
   return new Response(JSON.stringify({models:[{slug:'gpt-5.4',visibility:'list',display_name:'GPT-5.4'}]}),{status:200});
  };
  await assert.rejects(()=>invokeChatgptPlan({
   credential:makeCred(),
   model:'gpt-5.4',
   input:'ping',
   instructions:'Return pong.',
   reasoningEffort:'high',
   includeReceipt:true,
   planOnlyConfirmation:makeConf(new Date(BASE_NOW-24*HOUR+1).toISOString()),
   clock,
   fetchImpl
  }),/chatgpt-plan-only-settings-not-confirmed/);
  assert.deepEqual(calls,['https://api.openai.com/v1/models']);
 }
 // Case B: credential expires between /models lookup and /responses dispatch
 {
  const calls=[];
  let tick=0;
  const clock=()=>{tick++;return BASE_NOW+(tick===1?0:5);};
  const fetchImpl=async(url)=>{
   calls.push(url);
   return new Response(JSON.stringify({models:[{slug:'gpt-5.4',visibility:'list',display_name:'GPT-5.4'}]}),{status:200});
  };
  await assert.rejects(()=>invokeChatgptPlan({
   credential:makeCred(31,new Date(BASE_NOW-998).toISOString()),
   model:'gpt-5.4',
   input:'ping',
   instructions:'Return pong.',
   reasoningEffort:'high',
   includeReceipt:true,
   planOnlyConfirmation:makeConf(new Date(BASE_NOW).toISOString()),
   clock,
   fetchImpl
  }),/chatgpt-plan-consent-or-session-unavailable/);
  assert.deepEqual(calls,['https://api.openai.com/v1/models']);
 }
 // Case C: prompt/effort/unlisted-model boundaries fail closed before /responses
 {
  const calls=[];
  const fetchImpl=async(url)=>{
   calls.push(url);
   return new Response(JSON.stringify({models:[{slug:'gpt-5.4',visibility:'list',display_name:'GPT-5.4'}]}),{status:200});
  };
  await assert.rejects(()=>invokeChatgptPlan({
   credential:makeCred(),model:'gpt-5.4',input:'x',instructions:'a'.repeat(1801),clock:()=>BASE_NOW,fetchImpl
  }),/chatgpt-plan-prompt-invalid/);
  await assert.rejects(()=>invokeChatgptPlan({
   credential:makeCred(),model:'gpt-5.4',input:'x'.repeat(6001),instructions:'ok',clock:()=>BASE_NOW,fetchImpl
  }),/chatgpt-plan-prompt-invalid/);
  await assert.rejects(()=>invokeChatgptPlan({
   credential:makeCred(),model:'gpt-5.4',input:'ok',instructions:'ok',reasoningEffort:'high',includeReceipt:false,clock:()=>BASE_NOW,fetchImpl
  }),/chatgpt-plan-effort-invalid/);
  await assert.rejects(()=>invokeChatgptPlan({
   credential:makeCred(),model:'gpt-5.4',input:'ok',instructions:'ok',reasoningEffort:'medium',includeReceipt:true,clock:()=>BASE_NOW,fetchImpl
  }),/chatgpt-plan-effort-invalid/);
  assert.equal(calls.length,0);
  await assert.rejects(()=>invokeChatgptPlan({
   credential:makeCred(),model:'gpt-unlisted',input:'ok',instructions:'ok',planOnlyConfirmation:makeConf(new Date(BASE_NOW).toISOString()),clock:()=>BASE_NOW,fetchImpl
  }),/chatgpt-plan-model-not-available/);
  assert.deepEqual(calls,['https://api.openai.com/v1/models']);
 }
});

test('4096 #731/#734 synthetic transactional state-machine model vectors (canonicalJson-keyed)',()=>{
 const controlStates=[
  [false,true],[true,true],[false,false],[true,false],
  [false,true],[false,true],[false,true],[false,true]
 ];
 const approvalStates=[
  [false,false,false],[true,false,false],[false,true,false],[false,false,true],
  [true,true,false],[false,false,false],[false,false,false],[false,false,false]
 ];
 const scopeStates=[
  [true,false,true,true],[false,false,true,true],[true,true,true,true],[true,false,false,true],
  [true,false,true,false],[false,true,true,true],[true,true,false,false],[false,false,false,false]
 ];
 const keyModes=['fresh','replay-same','replay-divergent','fresh','replay-same','replay-divergent','fresh','replay-same'];
 const decide=([paused,verOk],[consumed,revoked,staleHead],[headOk,activeRes,verifierDistinct,shaValid],keyMode)=>{
  if(paused||!verOk)return 'ABORTED';
  if(keyMode==='replay-same')return 'REPLAY:reserved';
  if(keyMode==='replay-divergent')return 'CONFLICT';
  if(revoked||consumed||staleHead||!headOk)return 'DENIED';
  if(activeRes)return 'HELD';
  if(!verifierDistinct||!shaValid)return 'VERIFY_FAILED';
  return 'VERIFIED';
 };
 const counts=new Map();
 matrix4096([controlStates,approvalStates,scopeStates,keyModes],([c,a,s,k])=>{
  const out=decide(c,a,s,k);
  assert.equal(sha256(canonicalJson({c,a,s,k})).length,64);
  counts.set(out,(counts.get(out)||0)+1);
 });
 assert.equal(counts.get('ABORTED'),1536);
 assert.equal(counts.get('REPLAY:reserved'),960);
 assert.equal(counts.get('CONFLICT'),640);
 assert.equal(counts.get('DENIED'),660);
 assert.equal(counts.get('HELD'),120);
 assert.equal(counts.get('VERIFY_FAILED'),120);
 assert.equal(counts.get('VERIFIED'),60);
});

test('#731/#734 PGlite synthetic model DDL invariants: immutability, rollback, and receipt guard',async()=>{
 const db=new PGlite();
 await db.exec(`
  CREATE TABLE owner_approvals (
   id SERIAL PRIMARY KEY,
   grant_key TEXT NOT NULL UNIQUE,
   max_cost_cents INTEGER NOT NULL CHECK (max_cost_cents = 0),
   consumed BOOLEAN NOT NULL DEFAULT FALSE,
   revoked BOOLEAN NOT NULL DEFAULT FALSE
  );
  CREATE TABLE approval_audit_immutable (
   id SERIAL PRIMARY KEY,
   grant_key TEXT NOT NULL,
   digest TEXT NOT NULL
  );
  CREATE OR REPLACE FUNCTION deny_audit_mutation() RETURNS TRIGGER AS $$
  BEGIN
   RAISE EXCEPTION 'approval-immutable';
  END;
  $$ LANGUAGE plpgsql;
  CREATE TRIGGER approval_audit_immutable_trg
   BEFORE UPDATE OR DELETE ON approval_audit_immutable
   FOR EACH ROW EXECUTE FUNCTION deny_audit_mutation();

  CREATE TABLE attempt_records (
   id SERIAL PRIMARY KEY,
   state TEXT NOT NULL,
   attempt_receipt_id TEXT
  );
  CREATE OR REPLACE FUNCTION require_attempt_receipt() RETURNS TRIGGER AS $$
  BEGIN
   IF NEW.state = 'verified' AND (NEW.attempt_receipt_id IS NULL OR length(NEW.attempt_receipt_id) = 0) THEN
    RAISE EXCEPTION 'attempt receipt required';
   END IF;
   RETURN NEW;
  END;
  $$ LANGUAGE plpgsql;
  CREATE TRIGGER require_attempt_receipt_trg
   BEFORE INSERT OR UPDATE ON attempt_records
   FOR EACH ROW EXECUTE FUNCTION require_attempt_receipt();
 `);

 await db.query(`INSERT INTO owner_approvals (grant_key,max_cost_cents) VALUES ('g-1',0)`);
 await db.query(`INSERT INTO approval_audit_immutable (grant_key,digest) VALUES ('g-1','sha256:abc')`);
 await assert.rejects(()=>db.query(`UPDATE approval_audit_immutable SET digest='sha256:def' WHERE id=1`),/approval-immutable/);
 await assert.rejects(()=>db.query(`DELETE FROM approval_audit_immutable WHERE id=1`),/approval-immutable/);

 // Rollback restores consumed=false
 await db.exec(`BEGIN; UPDATE owner_approvals SET consumed=TRUE WHERE grant_key='g-1'; ROLLBACK;`);
 const res=await db.query(`SELECT consumed, revoked FROM owner_approvals WHERE grant_key='g-1'`);
 assert.deepEqual(res.rows[0],{consumed:false,revoked:false});

 // Attempt receipt guard blocks verified without receipt, allows with receipt
 await db.query(`INSERT INTO attempt_records (state,attempt_receipt_id) VALUES ('reserved',NULL)`);
 await assert.rejects(()=>db.query(`UPDATE attempt_records SET state='verified' WHERE id=1`),/attempt receipt required/);
 await db.query(`UPDATE attempt_records SET state='verified', attempt_receipt_id='rcpt-001' WHERE id=1`);
 const att=await db.query(`SELECT state,attempt_receipt_id FROM attempt_records WHERE id=1`);
 assert.deepEqual(att.rows[0],{state:'verified',attempt_receipt_id:'rcpt-001'});
 await db.close();
});

test('4096 #730-inspired consolidation replay-diffing & migration accounting vectors',()=>{
 const migDir=join(process.cwd(),'cloud','hatchable','migrations');
 const files=readdirSync(migDir).filter(f=>/^\d{4}_.*\.sql$/.test(f)).sort();
 const pre60=files.filter(f=>Number(f.slice(0,4))<=59);
 const from60=files.filter(f=>Number(f.slice(0,4))>=60&&Number(f.slice(0,4))<=63);
 assert.equal(pre60.length,62);
 assert.equal(from60.length,4);
 assert.deepEqual(from60,[
  '0060_admin_sandbox_admission.sql',
  '0061_council_observation_receipts.sql',
  '0062_admin_sandbox_executor_binding.sql',
  '0063_admin_sandbox_intent_tickets.sql'
 ]);

 const domains=['grants','receipts','nonces','policies','checkpoints','observations','tickets','bindings'];
 const presence=['absent','present','absent','present','absent','present','absent','present'];
 const keyOrders=[
  ['a','b','c'],['c','b','a'],['b','a','c'],['a','c','b'],
  ['c','a','b'],['b','c','a'],['a','b','c'],['c','b','a']
 ];
 const mutations=['identical','value-diff','extra-field','missing-field','identical','value-diff','extra-field','missing-field'];
 const classify=(present,a,b)=>{
  if(!present)return 'INSERT';
  return sha256(canonicalJson(a))===sha256(canonicalJson(b))?'SAFE_REPLAY':'CONFLICT_ABORT';
 };
 let inserts=0,replays=0,conflicts=0;
 matrix4096([domains,presence,keyOrders,mutations],([domain,pres,order,mut],i)=>{
  const base={a:domain,b:i%16,c:true};
  const altBase=mut==='identical'?base
   :mut==='value-diff'?{...base,b:(i%16)+1}
   :mut==='extra-field'?{...base,d:'x'}
   :{a:domain,b:i%16};
  const orderedKeys=[...order,...Object.keys(altBase).filter(k=>!order.includes(k))];
  const reordered=Object.fromEntries(orderedKeys.filter(k=>k in altBase).map(k=>[k,altBase[k]]));
  const outcome=classify(pres==='present',base,reordered);
  if(outcome==='INSERT')inserts++;
  else if(outcome==='SAFE_REPLAY')replays++;
  else conflicts++;
 });
 assert.equal(inserts,2048);
 assert.equal(replays,512);
 assert.equal(conflicts,1536);
});

test('#735-inspired release retention matrix + PGlite 0051 migration enforcement',async()=>{
 // Expectations are fixture labels from the receipt contract, not the normalizer.
 const targets=[['hatchable-v1',true],['hatchable-v191',true],['hatchable-v999999999',true],
  ['hatchable-v0',false],['hatchable-v01',false],['hatchable-v1000000000',false],['release-191',false]];
 const shas=[['a'.repeat(40),true],['abc',false],['A'.repeat(40),false],['z'.repeat(40),false]];
 const digests=[['sha256:'+'b'.repeat(64),true],['b'.repeat(64),false],['sha256:deadbeef',false]];
 const counts=[[1,true],[5000,true],[0,false],[5001,false],[-1,false],[1.5,false],['1',false]];
 const readbacks=[[true,true],[false,false],[null,false],['true',false]];
 const keys=[['rel-rcpt-01',true],['short',false],['Rel-rcpt-01',false]];
 let admitted=0,rejected=0;
 matrix([targets,shas,digests,counts,readbacks,keys],
  ([[target,t],[sourceSha,s],[artifactDigest,d],[manifestFileCount,c],[independentReadback,r],[key,k]])=>{
   const req={key,target,sourceSha,artifactDigest,manifestFileCount,independentReadback};
   const expected=t&&s&&d&&c&&r&&k;
   const label=JSON.stringify(req);
   const normalized=normalizeDeploymentReceiptRequest(req);
   if(expected){
    assert.deepEqual(normalized,req,label);
    assert.equal(Object.isFrozen(normalized),true,label);
    assert.equal(deploymentReceiptResource(req),
     `hatchable:deployment:proj_A6GCXRSKizko:${target}:${artifactDigest}:source:${sourceSha}`,label);
    admitted++;
   }else{
    assert.equal(normalized,null,label);
    assert.throws(()=>deploymentReceiptResource(req),/deployment-receipt-request-invalid/,label);
    rejected++;
   }
  },7056);
 assert.equal(admitted,6);
 assert.equal(rejected,7050);

 // Execute actual 0051_deployment_release_receipts.sql in isolated PGlite (minimal synthetic prerequisite DDL)
 const db=new PGlite();
 await db.exec(`
  CREATE TABLE brain_authority_grants (
   grant_id TEXT PRIMARY KEY
  );
  CREATE TABLE brain_owner_autonomy_profile (
   id INTEGER PRIMARY KEY,
   owner TEXT NOT NULL,
   allowed_operations JSONB NOT NULL DEFAULT '[]'::jsonb,
   version INTEGER NOT NULL DEFAULT 1,
   updated_at TIMESTAMPTZ NOT NULL DEFAULT statement_timestamp()
  );
  INSERT INTO brain_owner_autonomy_profile (id,owner,allowed_operations,version)
  VALUES (1,'michaeljwilliams0123','["repair.pr"]'::jsonb,1);
  INSERT INTO brain_authority_grants (grant_id) VALUES ('grant-rel-001');
 `);
 const sql0051=readFileSync(join(process.cwd(),'cloud','hatchable','migrations','0051_deployment_release_receipts.sql'),'utf8');
 await db.exec(sql0051);

 const prof=await db.query(`SELECT allowed_operations,version FROM brain_owner_autonomy_profile WHERE id=1`);
 assert.equal(prof.rows[0].version,2);
 assert.ok(prof.rows[0].allowed_operations.includes('cloud.deploy'));

 const sha='a'.repeat(40), dig='sha256:'+'b'.repeat(64), psha='c'.repeat(64);
 // Real migration CHECK constraints: use one valid baseline and change one field at a time.
 const insertReceipt=(target,count,readback)=>db.query(
  `INSERT INTO brain_deployment_release_receipts
   (receipt_key,target,source_sha,artifact_digest,manifest_file_count,independent_readback,grant_id,policy_sha,profile_version,stop_version)
   VALUES ('rel-rcpt-01',$1,$2,$3,$4,$5,'grant-rel-001',$6,2,1)`,
  [target,sha,dig,count,readback,psha]);
 for(const [target,count,readback] of [
  ['hatchable-v0',1,true],['hatchable-v01',1,true],
  ['hatchable-v1000000000',1,true],['release-191',1,true],
  ['hatchable-v191',0,true],['hatchable-v191',5001,true],['hatchable-v191',1,false]
 ]){
  await assert.rejects(()=>insertReceipt(target,count,readback),{code:'23514'});
 }

 await assert.rejects(()=>db.query(
  `INSERT INTO brain_deployment_release_receipts (receipt_key,target,source_sha,artifact_digest,manifest_file_count,independent_readback,grant_id,policy_sha,profile_version,stop_version)
   VALUES ('rel-rcpt-01','hatchable-v191',$1,$2,10,FALSE,'grant-rel-001',$3,2,1)`,[sha,dig,psha]
 ));
 await assert.rejects(()=>db.query(
  `INSERT INTO brain_deployment_release_receipts (receipt_key,target,source_sha,artifact_digest,manifest_file_count,independent_readback,grant_id,policy_sha,profile_version,stop_version)
   VALUES ('rel-rcpt-01','hatchable-v191',$1,$2,10,TRUE,'missing-grant',$3,2,1)`,[sha,dig,psha]
 ));
 await db.query(
  `INSERT INTO brain_deployment_release_receipts (receipt_key,target,source_sha,artifact_digest,manifest_file_count,independent_readback,grant_id,policy_sha,profile_version,stop_version)
   VALUES ('rel-rcpt-01','hatchable-v191',$1,$2,10,TRUE,'grant-rel-001',$3,2,1)`,[sha,dig,psha]
 );
 await assert.rejects(()=>db.query(`UPDATE brain_deployment_release_receipts SET manifest_file_count=11 WHERE receipt_key='rel-rcpt-01'`),/deployment-release-receipt-immutable/);
 await assert.rejects(()=>db.query(`DELETE FROM brain_deployment_release_receipts WHERE receipt_key='rel-rcpt-01'`),/deployment-release-receipt-immutable/);
 await assert.rejects(()=>db.query(`DELETE FROM brain_authority_grants WHERE grant_id='grant-rel-001'`));
 await db.close();
});
