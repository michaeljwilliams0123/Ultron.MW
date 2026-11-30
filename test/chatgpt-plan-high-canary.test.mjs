import test from 'node:test';
import assert from 'node:assert/strict';
import {invokeChatgptPlan} from '../src/providers/openai-chatgpt-plan.mjs';
const now=Date.parse('2026-11-30T19:00:00Z'),model='gpt-6.2-sol';
const credential={kind:'chatgpt-plan-oauth',issuer:'https://auth.openai.com',subject:'synthetic',client_id:'oaiapp_test',access_token:'synthetic-not-a-live-access-token',scope:'resource.invoke chatgpt.tokens.use.direct',saved_at:'2026-11-30T18:59:00Z',expires_in:3600};
const args={credential,model,now,input:'Synthetic integer test',instructions:'Return a concise test.',reasoningEffort:'high',includeReceipt:true};
function transport(terminal,{reject=false}={}){
 let posts=0;
 return {posts:()=>posts,fetchImpl:async(url,req)=>{
  if(url.endsWith('/models'))return {ok:true,json:async()=>({models:[{slug:model,visibility:'list',display_name:'Sol'}]})};
  posts++;const body=JSON.parse(req.body);assert.deepEqual(body.reasoning,{effort:'high'});assert.equal(body.store,false);assert.equal(body.stream,true);
  if(reject)return {ok:false,status:400};
  const events=[{type:'response.output_text.delta',delta:'Try a negative operand.'},{type:'response.completed',response:{status:'completed',...terminal}}];
  return {ok:true,body:new ReadableStream({start(c){c.enqueue(new TextEncoder().encode(events.map(e=>'data: '+JSON.stringify(e)+'\n\n').join('')));c.close()}})};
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
