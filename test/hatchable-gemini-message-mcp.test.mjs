import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

async function load() {
 const source=await readFile(new URL('../cloud/hatchable/mcp/ultron_gemini_message.js',import.meta.url),'utf8');
 const stubbed=source.replace("import {api,config} from 'hatchable';","const api=undefined,config=undefined;");
 return import('data:text/javascript;base64,'+Buffer.from(stubbed).toString('base64'));
}

function connected(response) {
 const calls=[];
 return {calls,ctx:{
  config:{get:async name=>name==='ULTRON_GEMINI_FREE_PROJECT_VERIFIED'?'true':null},
  api:{async call(...args){calls.push(args);return response;}}
 }};
}

test('admin MCP tool sends only the explicit message to the fixed Gemini model and returns its reply',async()=>{
 const {access,default:tool}=await load();
 const {ctx,calls}=connected({status:200,body:{candidates:[{finishReason:'STOP',content:{parts:[
  {text:'Internal thought',thought:true},{text:'Gemini reply'}
 ]}}]}});
 assert.equal(access,'admin');
 assert.deepEqual(await tool.handler({message:'A bounded question'},ctx),
  {ok:true,provider:'google-gemini',model:'gemini-3.5-flash-lite',reply:'Gemini reply',truncated:false});
 assert.deepEqual(calls,[['gemini_message',{method:'POST',path:'/v1beta/models/gemini-3.5-flash-lite:generateContent',
  body:{contents:[{role:'user',parts:[{text:'A bounded question'}]}],generationConfig:{maxOutputTokens:512}}}]]);
});

test('unverified project and extra or oversized input cause zero outbound calls',async()=>{
 const {default:tool}=await load();
 const {ctx,calls}=connected(null);
 for (const args of [{message:''},{message:'x'.repeat(4001)},{message:'x',model:'different'},{message:'x',history:[]}]) {
  assert.equal((await tool.handler(args,ctx)).reason,'invalid-message');
 }
 ctx.config.get=async()=>null;
 assert.equal((await tool.handler({message:'Bounded'},ctx)).reason,'free-project-not-verified');
 assert.equal(calls.length,0);
});

test('provider quota and errors fail without retry, fallback, or leaking raw details',async()=>{
 const {default:tool}=await load();
 for (const [status,reason] of [[429,'gemini-quota-exhausted'],[403,'gemini-connection-required'],[500,'gemini-unavailable']]) {
  const {ctx,calls}=connected({status,body:{error:{message:'private provider content'}}});
  assert.deepEqual(await tool.handler({message:'Bounded'},ctx),{ok:false,reason});
  assert.equal(calls.length,1);
 }
});

test('empty, blocked and malformed model responses fail without presenting provider metadata',async()=>{
 const {default:tool}=await load();
 for (const body of [{},{candidates:[{finishReason:'SAFETY',content:{parts:[{text:'Partial withheld response'}]}}]},
  {candidates:[{finishReason:'STOP',content:{parts:[{functionCall:{name:'unexpected'}}]}}]}]) {
  const {ctx}=connected({status:200,body});
  assert.deepEqual(await tool.handler({message:'Bounded'},ctx),{ok:false,reason:'gemini-no-text-reply'});
 }
});

test('unconnected Hatchable API gateway 412 is reported as a connection requirement',async()=>{
 const {default:tool}=await load();
 const {ctx,calls}=connected(null);
 ctx.api.call=async (...args)=>{
  calls.push(args);
  throw new Error('gateway internal/api/call 412: API "gemini_message" is not connected. The project\'s owner needs to paste the API key in the console.');
 };
 assert.deepEqual(await tool.handler({message:'Bounded'},ctx),{ok:false,reason:'gemini-connection-required'});
 assert.equal(calls.length,1);
});

test('structured setup errors and unrelated exceptions remain distinct and sanitized',async()=>{
 const {default:tool}=await load();
 for(const [error,reason] of [
  [Object.assign(new Error('private credential detail'),{code:'SetupRequired'}),'gemini-connection-required'],
  [new Error('gateway internal/api/call 503: upstream unavailable'),'gemini-unavailable'],
  [new Error('provider returned 412 in a different context'),'gemini-unavailable']
 ]){
  const {ctx}=connected(null);
  ctx.api.call=async()=>{throw error;};
  assert.deepEqual(await tool.handler({message:'Bounded'},ctx),{ok:false,reason});
 }
});
