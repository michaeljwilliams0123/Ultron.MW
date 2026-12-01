import test from 'node:test';
import assert from 'node:assert/strict';
import {dispatchReleaseAuthorization} from '../cloudflare/edge-shield/src/release-authorization.ts';
const base={origin:'https://ultron-mw-cloud.hatchable.site',secret:'x'.repeat(40),sourceSha:'a'.repeat(40)};
const scenarios=[
 ['transport timeout',async()=>{throw new DOMException('timeout','TimeoutError')}],
 ['503 after possible dispatch',async()=>new Response('unavailable',{status:503})],
 ['invalid response after possible dispatch',async()=>new Response('not-json',{status:200})],
 ['unrecognized successful response',async()=>new Response(JSON.stringify({status:'unknown'}),{status:200})]
];
for(const [name,respond] of scenarios){
 test(name+' yields reconciliation, not success or automatic retry',async()=>{
  let calls=0;
  const result=await dispatchReleaseAuthorization({...base,fetchImpl:async()=>{calls++;return respond()}});
  assert.deepEqual(result,{status:'reconcile-required'});
  assert.equal(calls,1);
 });
}
test('signed POST still refuses redirects and sends only once',async()=>{
 let calls=0;
 await assert.rejects(dispatchReleaseAuthorization({...base,fetchImpl:async(_,init)=>{
  calls++;assert.equal(init.redirect,'manual');return new Response(null,{status:307,headers:{location:'https://other.invalid'}});
 }}),/authorization-wakeup-http-307/);
 assert.equal(calls,1);
});
test('known provider dispositions remain explicit',async()=>{
 for(const status of ['dispatched','already-admitted','not-eligible']){
  const result=await dispatchReleaseAuthorization({...base,fetchImpl:async()=>new Response(JSON.stringify({status}),{status:200})});
  assert.deepEqual(result,{status});
 }
});
