import test from 'node:test';
import assert from 'node:assert/strict';
import {invokeChatgptPlan} from '../src/providers/openai-chatgpt-plan.mjs';
const now=Date.parse('2026-11-30T19:00:00Z'),model='gpt-6.2-sol';
const credential={kind:'chatgpt-plan-oauth',issuer:'https://auth.openai.com',subject:'synthetic',ext_agent_host_id:'host-synthetic',client_id:'oaiapp_test',access_token:'synthetic-not-a-live-access-token',scope:'resource.invoke chatgpt.tokens.use.direct',saved_at:'2026-11-30T18:59:00Z',expires_in:3600};
const confirmation={kind:'owner-confirmed-plan-only-settings',clientId:credential.client_id,hostId:credential.ext_agent_host_id,subject:credential.subject,appLimitPercent:50,appCreditsEnabled:false,confirmedAt:new Date(now).toISOString()};
const args={credential,model,now,clock:()=>now,planOnlyConfirmation:confirmation,input:'Synthetic integer test',instructions:'Return a concise test.',reasoningEffort:'high',includeReceipt:true};
function transport(terminal,{reject=false,extra=[],tail=''}={}){
 let posts=0;
 return {posts:()=>posts,fetchImpl:async(url,req)=>{
  if(url.endsWith('/models'))return {ok:true,json:async()=>({models:[{slug:model,visibility:'list',display_name:'Sol'}]})};
  posts++;const body=JSON.parse(req.body);assert.deepEqual(body.reasoning,{effort:'high'});assert.equal(body.store,false);assert.equal(body.stream,true);
  if(reject)return {ok:false,status:400};
  const events=[{type:'response.output_text.delta',delta:'Try a negative operand.'},{type:'response.completed',response:{status:'completed',...terminal}},...extra];
  return {ok:true,body:new ReadableStream({start(c){c.enqueue(new TextEncoder().encode(events.map(e=>'data: '+JSON.stringify(e)+'\n\n').join('')+tail));c.close()}})};
 }};
}
test('explicit High captures provider-confirmed model, effort and response identifier',async()=>{
 const t=transport({id:'resp_synthetic_1',model,reasoning:{effort:'high'},usage:{input_tokens:12,output_tokens:9,output_tokens_details:{reasoning_tokens:4}}});
 const r=await invokeChatgptPlan({...args,fetchImpl:t.fetchImpl});
 assert.equal(r.receipt.highVerified,true);assert.equal(r.receipt.responseId,'resp_synthetic_1');assert.equal(r.receipt.reasoningTokens,4);assert.equal(r.receipt.reportedEffort,'high');assert.equal(t.posts(),1);
});
test('missing or mismatched effort/model/id never proves High',async()=>{
 for(const terminal of [{id:'resp_synthetic',model},{id:'resp_synthetic',model,reasoning:{effort:'medium'}},{id:'resp_synthetic',model:'other-model',reasoning:{effort:'high'}},{model,reasoning:{effort:'high'}}]){
  const t=transport(terminal);const r=await invokeChatgptPlan({...args,fetchImpl:t.fetchImpl});assert.equal(r.receipt.highVerified,false);assert.equal(t.posts(),1);
 }
});
test('unsupported High response is not retried or downgraded',async()=>{
 const t=transport({}, {reject:true});await assert.rejects(()=>invokeChatgptPlan({...args,fetchImpl:t.fetchImpl}),/response-unavailable/);assert.equal(t.posts(),1);
});
test('unsupported effort and missing metadata opt-in are rejected before network',async()=>{
 for(const changed of [{reasoningEffort:'extra-high'},{includeReceipt:false}]){
  let calls=0;await assert.rejects(()=>invokeChatgptPlan({...args,...changed,fetchImpl:async()=>{calls++;throw Error('unexpected')}}),/effort-invalid/);assert.equal(calls,0);
 }
});

test('High requires a current account-bound no-credit acknowledgment at provider boundary before network',async()=>{
 for(const planOnlyConfirmation of [undefined,{...confirmation,appCreditsEnabled:true},{...confirmation,appLimitPercent:100},{...confirmation,hostId:'other'},{...confirmation,confirmedAt:new Date(now-25*3600000).toISOString()}]){
  let calls=0;await assert.rejects(()=>invokeChatgptPlan({...args,planOnlyConfirmation,fetchImpl:async()=>{calls++;throw Error('unexpected')}}),/plan-only-settings-not-confirmed/);assert.equal(calls,0);
 }
});
test('provider error after terminal or partial trailing SSE never certifies High',async()=>{
 const terminal={id:'resp_synthetic_1',model,reasoning:{effort:'high'}};
 for(const options of [{extra:[{type:'error',code:'server_error',message:'private raw message'}]},{tail:'data: {"type":"response.failed"'}]){
  const t=transport(terminal,options);await assert.rejects(()=>invokeChatgptPlan({...args,fetchImpl:t.fetchImpl}),/chatgpt-plan-(response-failed|truncated-stream)/);assert.equal(t.posts(),1);
 }
});
test('terminal error, inconsistent usage, or non-string model metadata cannot establish success',async()=>{
 const terminal={id:'resp_synthetic_1',model,reasoning:{effort:'high'}};
 const t=transport({...terminal,error:{code:'server_error'}});await assert.rejects(()=>invokeChatgptPlan({...args,fetchImpl:t.fetchImpl}),/invalid-terminal/);
 for(const value of [{...terminal,model:[model]},{...terminal,usage:{output_tokens:2,output_tokens_details:{reasoning_tokens:9}}}]){
  const x=transport(value);const r=await invokeChatgptPlan({...args,fetchImpl:x.fetchImpl});assert.equal(r.receipt.highVerified,false);
 }
});

test('malformed supplied token counts cannot certify High, while absent usage stays optional',async()=>{
 const terminal={id:'resp_synthetic_1',model,reasoning:{effort:'high'}};
 for(const usage of [{input_tokens:-1},{output_tokens:'9'},{output_tokens_details:{reasoning_tokens:1.5}}]){
  const t=transport({...terminal,usage});const r=await invokeChatgptPlan({...args,fetchImpl:t.fetchImpl});assert.equal(r.receipt.highVerified,false);
 }
 const t=transport(terminal);const r=await invokeChatgptPlan({...args,fetchImpl:t.fetchImpl});assert.equal(r.receipt.highVerified,true);
});

import {spawnSync} from 'node:child_process';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';

for(const command of ['canary','canary-high'])test(command+' checks stored acknowledgment before any OAuth refresh',()=>{
 const home=mkdtempSync(join(tmpdir(),'ultron-high-cli-'));
 try{
  const dir=join(home,'.ultron','chatgpt-plan');mkdirSync(dir,{recursive:true});
  const stored={...credential,ext_agent_host_id:'urn:uuid:3c5e7c3a-29ce-4cbd-bc0c-1b904962b14d',refresh_token:'synthetic-refresh-not-live',saved_at:'2020-01-01T00:00:00Z'};
  const session=join(dir,'selected-session.json'),policy=join(dir,'owner-plan-only-confirmation.json'),marker=join(home,'network-attempt');
  const original=JSON.stringify(stored);writeFileSync(session,original);
  const preload=join(home,'mock-network.mjs');
  writeFileSync(preload,"import {homedir} from 'node:os'; import {writeFileSync} from 'node:fs'; if(homedir()!==process.env.TEST_HOME) throw Error('fixture-home-mismatch'); globalThis.fetch=async()=>{writeFileSync(process.env.TEST_MARKER,'attempted');throw Error('synthetic-network-blocked')};");
  const cli=fileURLToPath(new URL('../scripts/chatgpt-plan-council.mjs',import.meta.url));
  const run=()=>spawnSync(process.execPath,['--import',pathToFileURL(preload).href,cli,command,model],{encoding:'utf8',timeout:20000,env:{...process.env,HOME:home,USERPROFILE:home,TEST_HOME:home,TEST_MARKER:marker}});
  const valid={...confirmation,hostId:stored.ext_agent_host_id,confirmedAt:new Date().toISOString()};
  for(const ack of [null,{...valid,confirmedAt:'2020-01-01T00:00:00Z'},{...valid,subject:'different-owner'}]){
   if(ack)writeFileSync(policy,JSON.stringify(ack));else rmSync(policy,{force:true});
   const r=run();assert.equal(r.status,1,r.stderr);
   assert.match(r.stderr,/chatgpt-plan-only-settings-not-confirmed/);
   assert.equal(existsSync(marker),false);assert.equal(readFileSync(session,'utf8'),original);
   assert.equal(existsSync(join(dir,'refresh.lock')),false);
  }
  writeFileSync(policy,JSON.stringify(valid));
  const allowed=run();assert.equal(allowed.status,1,allowed.stderr);
  assert.equal(existsSync(marker),true,'valid acknowledgment permits the mocked refresh');
 }finally{rmSync(home,{recursive:true,force:true});}
});

test('High acknowledgment expiring during catalog lookup denies inference dispatch',async()=>{
 let clock=now,catalogs=0,posts=0;
 const nearExpiry={...confirmation,confirmedAt:new Date(now-24*3600000+1).toISOString()};
 const t=transport({id:'resp_synthetic_expiry',model,reasoning:{effort:'high'}});
 await assert.rejects(()=>invokeChatgptPlan({...args,clock:()=>clock,planOnlyConfirmation:nearExpiry,fetchImpl:async(url,req)=>{
  if(url.endsWith('/models')){
   catalogs++;return {ok:true,json:async()=>{clock+=2;return {models:[{slug:model,visibility:'list',display_name:'Sol'}]}}};
  }
  posts++;return t.fetchImpl(url,req);
 }}),/plan-only-settings-not-confirmed/);
 assert.equal(catalogs,1);assert.equal(posts,0);
});
