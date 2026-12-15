import test from 'node:test';
import assert from 'node:assert/strict';
import {createLocalOllamaRepairModel} from '../src/autonomous-repair-ollama.mjs';

const messages=[{role:'system',content:'Return one patch.'},{role:'user',content:'Fix arithmetic.'}];
test('local repair inference uses only the pinned loopback model and bounded options',async()=>{
 let request;
 const model=createLocalOllamaRepairModel({fetcher:async(url,init)=>{
  request={url,init};
  return new Response(JSON.stringify({model:'qwen3:8b',done:true,done_reason:'stop',message:{role:'assistant',content:'candidate'}}));
 }});
 assert.equal(await model(messages),'candidate');
 assert.equal(request.url,'http://127.0.0.1:11434/api/chat');
 assert.equal(request.init.redirect,'error');
 const body=JSON.parse(request.init.body);
 assert.equal(body.model,'qwen3:8b');
 assert.equal(body.stream,false);
 assert.equal(body.think,false);
 assert.equal(body.format,'json');
 assert.equal(body.options.num_predict,400);
 assert.deepEqual(body.messages,messages);
});
test('rejects invalid inputs, wrong model, incomplete and oversized outputs without fallback',async()=>{
 let calls=0;
 const model=createLocalOllamaRepairModel({fetcher:async()=>{
  calls++;return new Response(JSON.stringify({model:'other',done:true,done_reason:'stop',message:{content:'x'}}));
 }});
 await assert.rejects(model([{role:'tool',content:'x'}]),/request-invalid/);
 assert.equal(calls,0);
 await assert.rejects(model(messages),/response-invalid/);
 assert.equal(calls,1);
 for(const payload of [
  {model:'qwen3:8b',done:false,message:{role:'assistant',content:'x'}},
  {model:'qwen3:8b',done:true,done_reason:'stop',message:{role:'assistant',content:'x'.repeat(15001)}}
 ]){
  const m=createLocalOllamaRepairModel({fetcher:async()=>new Response(JSON.stringify(payload))});
  await assert.rejects(m(messages),/response-invalid/);
 }
});
test('provider failure is terminal for this invocation, not a paid fallback',async()=>{
 let calls=0;
 const model=createLocalOllamaRepairModel({fetcher:async()=>{calls++;throw Error('offline');}});
 await assert.rejects(model(messages),/offline/);
 assert.equal(calls,1);
});

test('rejects truncated and oversized transport output',async()=>{
 for(const raw of [
  JSON.stringify({model:'qwen3:8b',done:true,done_reason:'length',message:{role:'assistant',content:'partial'}}),
  ' '.repeat(65537)
 ]){
  const model=createLocalOllamaRepairModel({fetcher:async()=>new Response(raw)});
  await assert.rejects(model(messages),/response-invalid/);
 }
});