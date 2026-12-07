import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';
import {webcrypto,createHash} from 'node:crypto';
const root=new URL('../cloud/hatchable/public/',import.meta.url);
const read=f=>readFile(new URL(f,root),'utf8');
const credential='A'.repeat(43),repo='michaeljwilliams0123/Ultron.MW-Admin-Sandbox';
async function fixture({badDigest=false,lost=false,wrongCredential=false,wrongTarget=false}={}){
 const plan={schema:'ultron.admin.plan.v1',owner:'michaeljwilliams0123',repository:wrongTarget?'other/repo':repo,operation:'repository.settings.update',params:{setting:'delete_branch_on_merge',value:true},expected:{value:false},idempotencyKey:'admin:sandbox-ui-test',expiresAt:new Date(Date.now()+120000).toISOString(),maxCostCents:0};
 const digest=createHash('sha256').update(JSON.stringify(plan)).digest('hex');
 const envelope={payload:JSON.stringify({grantId:'owner-ui-test',resource:'ultron:github:'+repo+':sha256:'+digest}),signature:'A'.repeat(86)};
 const ids=['plan','envelope','credential','load','prepare','authorize','reconcile','details','status'];
 const dom=Object.fromEntries(ids.map(id=>[id,{value:'',textContent:'',disabled:false,events:{},addEventListener(k,fn){this.events[k]=fn},replaceChildren(){},append(o){this.value=o.value}}]));
 dom.plan.value=JSON.stringify(plan);dom.envelope.value=JSON.stringify(envelope);dom.credential.value=credential;
 const calls=[];let gestures=0;
 const fetch=async(path,opts={})=>{
  const body=opts.body&&JSON.parse(opts.body);calls.push({path,body});
  if(path==='/api/brain/owner-passkeys')return {ok:true,json:async()=>({ok:true,credentials:[{credentialId:credential,label:'Fixture'}]})};
  assert.equal(path,'/api/brain/admin-sandbox-passkey');
  if(body.mode==='prepare-signed')return {ok:true,json:async()=>({ok:true,status:'prepared',grantId:'owner-ui-test',challengeId:'admin-stepup-12345678-1234-1234-1234-123456789abc',challenge:'A'.repeat(43),credentialId:credential,rpId:'ultron-mw-cloud.hatchable.site',userVerification:'required',expiresAt:plan.expiresAt,planDigest:badDigest?'b'.repeat(64):digest,providerWrites:0})};
  if(body.mode==='status')return {ok:true,json:async()=>({ok:true,status:'observed',grantId:body.grantId,challengeId:body.challengeId,planDigest:digest,proofVerified:true,proofConsumed:false,expired:false,executionState:'not-recorded',dispatchStatus:null,providerWrites:0,authorizesExecution:false})};
  assert.equal(body.mode,'submit');
  if(lost)throw Error('network unavailable');
  return {ok:true,json:async()=>({ok:true,status:'verified',challengeId:body.proof.challengeId,planDigest:digest,providerWrites:0})};
 };
 const context={document:{getElementById:id=>dom[id],createElement:()=>({})},location:{hostname:'ultron-mw-cloud.hatchable.site'},crypto:webcrypto,TextEncoder,Uint8Array,atob,btoa,fetch,confirm:()=>true,navigator:{credentials:{get:async opts=>{gestures++;assert.equal(opts.publicKey.userVerification,'required');return {type:'public-key',rawId:Uint8Array.from(atob((wrongCredential?'B':'A')+'A'.repeat(42)+'='),x=>x.charCodeAt(0)).buffer,response:{authenticatorData:new Uint8Array([1]),clientDataJSON:new Uint8Array([2]),signature:new Uint8Array([3])}}}}}};
 runInNewContext(await read('admin-sandbox-owner.js'),context);
 return {dom,calls,gestures:()=>gestures,click:id=>dom[id].events.click()};
}
test('mobile owner proof confirms exact plan, never executes provider write',async()=>{
 const h=await fixture();await h.click('prepare');assert.equal(h.dom.authorize.disabled,false);assert.match(h.dom.details.textContent,/Ultron.MW-Admin-Sandbox/);await h.click('authorize');assert.equal(h.gestures(),1);assert.equal(h.calls.filter(c=>c.body?.mode==='submit').length,1);assert.match(h.dom.status.textContent,/proof verified.*no provider write/i);assert.equal(h.dom.authorize.disabled,true);
});
test('wrong scope, mismatched digest and wrong passkey cannot submit',async()=>{
 for(const options of [{wrongTarget:true},{badDigest:true},{wrongCredential:true}]){
  const h=await fixture(options);await h.click('prepare');await h.click('authorize');assert.equal(h.calls.filter(c=>c.body?.mode==='submit').length,0);
 }
});
test('ambiguous submission locks the ceremony and does not retry',async()=>{
 const h=await fixture({lost:true});await h.click('prepare');await h.click('authorize');await h.click('authorize');await h.click('prepare');assert.equal(h.calls.filter(c=>c.body?.mode==='submit').length,1);assert.match(h.dom.status.textContent,/uncertain|unavailable/i);assert.equal(h.dom.prepare.disabled,true);
 await h.click('reconcile');assert.equal(h.calls.filter(c=>c.body?.mode==='submit').length,1);assert.equal(h.calls.filter(c=>c.body?.mode==='status').length,1);assert.match(h.dom.status.textContent,/proof verified.*no provider write/i);
 assert.equal(h.dom.prepare.disabled,true);

});
test('page uses explicit proof-only language and no persistent client secret storage',async()=>{
 const html=await read('admin-sandbox-owner.html'),js=await read('admin-sandbox-owner.js');assert.match(html,/no provider write/i);assert.match(html,/data-sign-in-card/);assert.doesNotMatch(js,/localStorage|sessionStorage|document\.cookie|credentials\.create/);
});
