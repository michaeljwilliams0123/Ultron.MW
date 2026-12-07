import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const HTML=readFileSync(new URL('../cloud/hatchable/public/passkey-owner.html',import.meta.url),'utf8');
const JS=readFileSync(new URL('../cloud/hatchable/public/github-branch-canary.js',import.meta.url),'utf8');
const SHA='9e6a18870303b2d75926feb7c93f5cc610ff69e3';
const TIME=Date.parse('2026-11-12T15:00:00.000Z');
const PREPARED={
 taskId:'hb-1234567890abcdef12345678',sourceSha:SHA,
 branch:'ultron/canary-hb-1234567890abcdef12345678',
 planSha256:'a'.repeat(64)
};
const GRANT={actor:'worker:builder',objectiveId:'ultron-task-'+PREPARED.taskId,
 operation:'repair.branch.create',
 resource:'github:branch:michaeljwilliams0123/Ultron.MW:'+PREPARED.branch+
  ':sha256:'+PREPARED.planSha256,
 administrativeChange:false,policySha:'b'.repeat(64),
 profileVersion:7,stopVersion:5};
function fixture({allowed=true,passkeys=1,ci=true,submitOutcome='success',receipt=null,receiptUnavailable=false,storage=new Map(),mobile=false,cancelPasskey=false}={}){
 const elements=new Map(),requests=[],reads=[];
 function element(id){
  if(!elements.has(id))elements.set(id,{
   value:'',textContent:'',disabled:false,handlers:{},options:[],
   replaceChildren(){this.options=[];this.value=''},append(option){this.options.push(option);if(!this.value)this.value=option.value},
   addEventListener(type,handler){this.handlers[type]=handler}
  });
  return elements.get(id);
 }
 let clipboard='',confirmed=0,assertions=0;
 const credentialBytes=new Uint8Array(24).fill(7);
 const credentialId=Buffer.from(credentialBytes).toString('base64url');
 class Clock extends Date{static now(){return TIME}}
 const profile={paused:false,maxPaidCents:0,allowedOperations:
  allowed?['repair.branch.create','owner.passkey.enroll']:['owner.passkey.enroll']};
 const registry={credentials:Array.from({length:passkeys},(_,i)=>({credentialId:mobile?credentialId:'cred-'+i}))};
 const connectivity={github:{mainSha:SHA},ci:{sourceSha:SHA,state:ci?'observed':'unavailable',conclusion:ci?'success':null}};
 const respond=(status,body)=>({ok:status>=200&&status<300,status,json:async()=>body});
 const fetch=async(path,options={})=>{
  const body=options.body?JSON.parse(options.body):null;
  if(body)requests.push({path,body}); else reads.push(path);
  if(path==='/api/brain/autonomy')return respond(200,{ok:true,profile});
  if(path==='/api/brain/owner-passkeys')return respond(200,{ok:true,...registry});
  if(path==='/api/brain/connectivity')return respond(200,{ok:true,...connectivity});
  if(path==='/api/brain/github-branch-canary'&&!body){if(receiptUnavailable)throw Error('network');return respond(200,{ok:true,receipt});}
  if(path==='/api/brain/github-branch-passkey'&&body?.mode==='prepare')return respond(200,{ok:true,status:'prepared',grantId:'passkey-test-mobile-123456789',credentialId,challenge:'A'.repeat(43),rpId:'ultron-mw-cloud.hatchable.site',expiresAt:new Date(TIME+300000).toISOString()});
  if(path==='/api/brain/github-branch-passkey'&&body?.mode==='submit')return respond(submitOutcome==='success'?201:202,submitOutcome==='success'?{ok:true,status:'success',branch:PREPARED.branch,providerReadbackStatus:'matched'}:{ok:false,status:'reconcile-required'});
  if(path==='/api/brain/github-branch-canary'&&body?.mode==='prepare')
   return respond(200,{ok:true,status:'prepared',prepared:PREPARED,
    ownerGrantRequest:GRANT,plan:{parameters:{branch:PREPARED.branch}}});
  if(path==='/api/brain/github-branch-canary'&&body?.mode==='submit')
   return submitOutcome==='success'?
    respond(201,{ok:true,status:'success',branch:PREPARED.branch,commitSha:SHA,
     idempotencyKey:'ultron-task-'+PREPARED.taskId,
     productionAccepted:false,providerReadbackStatus:'matched'}):
    respond(202,{ok:false,status:'reconcile-required',error:'provider-outcome-unresolved'});
  if(path==='/api/brain/github-branch-canary'&&body?.mode==='reconcile')
   return respond(200,{ok:true,status:'reconciled_success',
    providerReadbackStatus:'matched',receipt:{idempotencyKey:'ultron-task-'+PREPARED.taskId}});
  throw Error('unexpected API '+path);
 };
 const ctx={
  document:{getElementById:element,createElement:()=>({value:'',textContent:''})},
  location:{hostname:'ultron-mw-cloud.hatchable.site'},Uint8Array,atob,btoa,
  navigator:{clipboard:{readText:async()=>clipboard,writeText:async t=>{clipboard=t}},...(mobile?{credentials:{get:async({publicKey})=>{assertions++;assert.equal(publicKey.userVerification,'required');if(cancelPasskey)throw Error('cancelled');return {type:'public-key',rawId:credentialBytes,response:{authenticatorData:new Uint8Array([1,2]),clientDataJSON:new Uint8Array([3,4]),signature:new Uint8Array([5,6])}}}}}:{})},
  window:{},Date:Clock,console,
  localStorage:{getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)},
  confirm:()=>{confirmed++;return true},
  fetch
 };
 runInNewContext(JS,ctx);
 return {element,requests,reads,confirmations:()=>confirmed,assertions:()=>assertions,
  clipboard:()=>clipboard,setClipboard:value=>{clipboard=value},
  setManualEnvelope:value=>{element('gh-envelope').value=value},
  signed:({seconds=290,request=GRANT,once=false}={})=>JSON.stringify({
   payload:JSON.stringify({...request,authorizedBy:'michaeljwilliams0123',
    grantId:'owner-test-approval-1234',notBefore:new Date(TIME-30000).toISOString(),
    ...(once?{schema:'ultron.security-branch-grant.v2',expiresAt:null}:
     {expiresAt:new Date(TIME+seconds*1000).toISOString()})}),
   signature:'A'.repeat(86)}),
  click:async id=>{
   const click=element(id).handlers.click;
   assert.equal(typeof click,'function',id+' should be wired');
   await click();
  }
 };
}
test('one-page UI has distinct GitHub grant-based canary controls',()=>{
 for(const id of ['gh-check','gh-source','gh-prepare','gh-branch','gh-grant',
  'gh-copy','gh-envelope','gh-paste','gh-submit','gh-reconcile','gh-status-text','gh-receipt-status'])
  assert.match(HTML,new RegExp('id="'+id+'"'));
 assert.match(HTML,/GitHub.*branch/i);
});
test('readiness blocks a write when no owner passkey or operation enablement exists',async()=>{
 for(const options of [{passkeys:0},{allowed:false},{ci:false}]){
  const h=fixture(options);
  await h.click('gh-check');
  assert.equal(h.element('gh-prepare').disabled,true);
  await h.click('gh-prepare');
  assert.equal(h.requests.some(x=>x.body.mode==='prepare'),false);
  assert.match(h.element('gh-status-text').textContent,/(passkey|repair.branch.create|CI)/i);
 }
});
test('signed grant must match prepared branch and have enough time for owner authorization',async()=>{
 const h=fixture();
 await h.click('gh-check');await h.click('gh-prepare');
 assert.equal(h.element('gh-branch').value,PREPARED.branch);
 h.setClipboard(h.signed({request:{...GRANT,resource:'mismatch'}}));
 await h.click('gh-paste');
 assert.match(h.element('gh-status-text').textContent,/mismatch/i);
 assert.equal(h.element('gh-envelope').value,'');
 h.setClipboard(h.signed({seconds:60}));
 await h.click('gh-paste');
 assert.match(h.element('gh-status-text').textContent,/expiry|expire/i);
 assert.equal(h.element('gh-submit').disabled,true);
 h.setClipboard(h.signed());
 await h.click('gh-paste');
 assert.equal(h.element('gh-submit').disabled,false);
});
test('authorized branch submission sends exactly one mutation request',async()=>{
 const h=fixture();
 await h.click('gh-check');await h.click('gh-prepare');await h.click('gh-copy');
 assert.match(h.clipboard(),/repair.branch.create/);
 h.setClipboard(h.signed());await h.click('gh-paste');
 await h.click('gh-submit');
 assert.match(h.element('gh-status-text').textContent,/independent|readback|receipt/i);
 await h.click('gh-submit');
 assert.match(h.element('gh-status-text').textContent,/already submitted/i);
 assert.equal(h.requests.filter(x=>x.body.mode==='submit').length,1);
 assert.equal(h.confirmations(),1);
 assert.equal(h.element('gh-submit').disabled,true);
});
test('ambiguous GitHub response never blindly resubmits; owner can reconcile read-only',async()=>{
 const h=fixture({submitOutcome:'ambiguous'});
 await h.click('gh-check');await h.click('gh-prepare');
 h.setClipboard(h.signed());await h.click('gh-paste');
 await h.click('gh-submit');
 assert.equal(h.requests.filter(x=>x.body.mode==='submit').length,1);
 assert.equal(h.element('gh-submit').disabled,true);
 assert.equal(h.element('gh-reconcile').disabled,false);
 await h.click('gh-reconcile');
 assert.equal(h.requests.filter(x=>x.body.mode==='reconcile').length,1);
 assert.equal(h.requests.filter(x=>x.body.mode==='submit').length,1);
 assert.match(h.element('gh-status-text').textContent,/reconciled/i);
});

test('rapid concurrent clicks cannot authorize two branch submissions',async()=>{
 const h=fixture();
 await h.click('gh-check');await h.click('gh-prepare');
 h.setClipboard(h.signed());await h.click('gh-paste');
 await Promise.all([h.click('gh-submit'),h.click('gh-submit')]);
 assert.equal(h.requests.filter(x=>x.body.mode==='submit').length,1);
 assert.equal(h.confirmations(),1);
});

test('reload displays the exact stored receipt without a write or a grant',async()=>{
 const receipt={state:'completed',branch:PREPARED.branch,idempotencyKey:'ultron-task-'+PREPARED.taskId,commitSha:SHA,providerReadbackStatus:'matched'};
 const h=fixture({receipt});
 await new Promise(resolve=>setImmediate(resolve));
 assert.match(h.element('gh-receipt-status').textContent,new RegExp(SHA));
 assert.match(h.element('gh-receipt-status').textContent,/stored provider audit matched/);
 assert.equal(h.requests.length,0);
 assert.equal(h.confirmations(),0);
 const unavailable=fixture({receiptUnavailable:true});
 await new Promise(resolve=>setImmediate(resolve));
 assert.match(unavailable.element('gh-receipt-status').textContent,/unavailable/i);
 assert.equal(unavailable.requests.length,0);
});

test('#527: a branch-once signature has no countdown and preserves explicit one-shot submission',async()=>{
 const h=fixture();
 await h.click('gh-check');await h.click('gh-prepare');
 h.setClipboard(h.signed({once:true}));await h.click('gh-paste');
 assert.match(h.element('gh-status-text').textContent,/no time limit/);
 assert.equal(h.element('gh-submit').disabled,false);
 await Promise.all([h.click('gh-submit'),h.click('gh-submit')]);
 assert.equal(h.requests.filter(x=>x.body.mode==='submit').length,1);
 assert.equal(h.confirmations(),1);
});

test('#527: reload restores unsigned request, never stores envelope or resubmits an ambiguous write',async()=>{
 const storage=new Map(),first=fixture({storage});
 await first.click('gh-check');await first.click('gh-prepare');
 const envelope=first.signed({once:true});
 first.setClipboard(envelope);await first.click('gh-paste');
 assert.equal([...storage.values()].join('').includes('owner-test-approval-1234'),false);
 assert.equal([...storage.values()].join('').includes('A'.repeat(86)),false);
 const second=fixture({storage,submitOutcome:'ambiguous'});
 assert.equal(second.element('gh-branch').value,PREPARED.branch);
 assert.equal(second.element('gh-paste').disabled,false);
 assert.equal(second.element('gh-submit').disabled,true);
 assert.equal(second.element('gh-envelope').value,'');
 second.setClipboard(envelope);await second.click('gh-paste');await second.click('gh-submit');
 assert.equal(second.requests.filter(x=>x.body.mode==='submit').length,1);
 const third=fixture({storage});
 assert.equal(third.element('gh-submit').disabled,true);
 assert.equal(third.element('gh-reconcile').disabled,false);
 await third.click('gh-submit');
 await third.click('gh-reconcile');
 assert.equal(third.requests.filter(x=>x.body.mode==='submit').length,0);
 assert.equal(third.requests.filter(x=>x.body.mode==='reconcile').length,1);
 assert.equal([...storage.values()].join('').includes('A'.repeat(86)),false);
});

test('mobile path uses one explicit passkey ceremony and never stores assertion proof',async()=>{
 const storage=new Map(),h=fixture({mobile:true,storage});
 await h.click('gh-check');await h.click('gh-prepare');await h.click('gh-mobile-prepare');
 assert.equal(h.element('gh-mobile-submit').disabled,false);
 await Promise.all([h.click('gh-mobile-submit'),h.click('gh-mobile-submit')]);
 assert.equal(h.assertions(),1);
 assert.equal(h.requests.filter(x=>x.path==='/api/brain/github-branch-passkey'&&x.body.mode==='submit').length,1);
 assert.equal([...storage.values()].join('').includes('authenticatorData'),false);
});
test('cancelled mobile passkey never submits a provider request',async()=>{
 const h=fixture({mobile:true,cancelPasskey:true});
 await h.click('gh-check');await h.click('gh-prepare');await h.click('gh-mobile-prepare');await h.click('gh-mobile-submit');
 assert.equal(h.assertions(),1);assert.equal(h.requests.filter(x=>x.body.mode==='submit').length,0);
});
test('uncertain mobile submission can only reconcile the existing plan',async()=>{
 const h=fixture({mobile:true,submitOutcome:'ambiguous'});
 await h.click('gh-check');await h.click('gh-prepare');await h.click('gh-mobile-prepare');await h.click('gh-mobile-submit');
 await h.click('gh-prepare');await h.click('gh-mobile-submit');await h.click('gh-reconcile');
 assert.equal(h.requests.filter(x=>x.body.mode==='submit').length,1);
 assert.equal(h.requests.filter(x=>x.body.mode==='reconcile').length,1);
});

test('mobile release is declared default-off in Hatchable and the phone UI separates the two methods',()=>{
 const manifest=readFileSync(new URL('../cloud/hatchable/hatchable.toml',import.meta.url),'utf8');
 assert.match(manifest,/\[\[secret\]\]\s+name = "ULTRON_GITHUB_BRANCH_PASSKEY_ENABLED"\s+required = false/);
 assert.match(HTML,/Choose the mobile passkey method when enabled/);
 assert.match(HTML,/min-height:44px/);
 assert.match(HTML,/:focus-visible/);
 assert.match(HTML,/GitHub branch canaries are separately limited/);
});
