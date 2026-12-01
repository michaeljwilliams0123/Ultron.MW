import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { wakeHandoff } from '../scripts/github-handoff-wake.mjs';
const repo={id:1424939667,full_name:'michaeljwilliams0123/Ultron.MW',private:false};
const H='a'.repeat(40), B='b'.repeat(40), actor={id:308995719,login:'michaeljwilliams0123'};
const body=`HANDOFF -> ChatGPT\nSTATE: READY_FOR_REVIEW\nTASK: #628\nHEAD: ${H}\nBASE: ${B}\nEVIDENCE/NEXT: untrusted text`;
const event=()=>({action:'created',repository:repo,sender:actor,issue:{number:628,state:'open',pull_request:{}},comment:{id:7297672975,user:actor,body}});
const pr=()=>({number:628,state:'open',head:{sha:H,repo},base:{sha:B,ref:'main',repo}});
const secret='s'.repeat(32);
const now=()=>1760000000000;
function harness(e=event(),p=pr(),status=202){
 const calls=[];
 const fetchImpl=async (url,opts)=>{calls.push({url,opts});return calls.length===1?{ok:true,status:200,json:async()=>p}:{status,json:async()=>({schema:'ultron.signed-event-admission.v1',ok:true,status:status===202?'admitted-not-executed':'duplicate-delivery',...(status===202?{taskId:9673,immediateScheduled:true}:{immediateScheduled:false})})};};
 return {calls,run:()=>wakeHandoff({event:e,githubToken:'test-only',secret,now,fetchImpl})};
}
test('a current exact revision wakes the existing inbox with metadata only',async()=>{
 const h=harness();assert.equal((await h.run()).status,'admitted-not-executed');assert.equal(h.calls.length,2);
 const {url,opts}=h.calls[1];assert.equal(url,'https://ultron-mw-cloud.hatchable.site/api/brain/events');
 const envelope=JSON.parse(opts.body),raw=JSON.parse(envelope.raw);
 assert.deepEqual(raw,{schema:'ultron.signed-event.v1',source:'github-bridge',deliveryId:`handoff-628-7297672975-${H}-${B}`,objective:'repo.prs'});
 assert.equal(envelope.signature,'sha256='+createHmac('sha256',secret).update(envelope.timestamp+'.'+envelope.raw).digest('hex'));
 assert.ok(!opts.body.includes('untrusted text'));assert.equal(opts.redirect,'error');
 const d=harness(event(),pr(),200);assert.equal((await d.run()).status,'duplicate-delivery');assert.equal(JSON.parse(d.calls[1].opts.body).raw,envelope.raw);
});
test('reject untrusted, malformed, stale or wrong repository handoffs without an inbox call',async()=>{
 for(const mutate of [e=>e.sender={id:1,login:'stranger'},e=>e.comment.body=e.comment.body.replace(H,H+'junk'),e=>e.comment.body+='\nHEAD: '+H,e=>e.repository={...repo,id:1},e=>e.comment.body=e.comment.body.replace('#628','#629'),e=>e.action='edited']){
  const e=event();mutate(e);const h=harness(e);assert.equal((await h.run()).status,'ignored');assert.equal(h.calls.length,0);
 }
 for(const mutate of [p=>p.head.sha='c'.repeat(40),p=>p.base.sha='c'.repeat(40),p=>p.head.repo={...repo,id:2},p=>p.base.ref='integration',p=>p.state='closed']){
  const p=pr();mutate(p);const h=harness(event(),p);assert.equal((await h.run()).status,'stale-or-out-of-scope');assert.equal(h.calls.length,1);
 }
});
test('missing credentials and failed admission cannot masquerade as success',async()=>{
 let count=0;const fetchImpl=async()=>{count++;throw Error('network');};
 await assert.rejects(wakeHandoff({event:event(),githubToken:'test-only',secret:'',now,fetchImpl}),/binding-unavailable/);assert.equal(count,0);
 const h=harness(event(),pr(),503);await assert.rejects(h.run(),/admission-unverified/);assert.equal(h.calls.length,2);
});

const receipt={schema:'ultron.signed-event-admission.v1',ok:true,status:'admitted-not-executed',taskId:9673,immediateScheduled:true};
function runReceipt(response=receipt,status=202){let n=0;return wakeHandoff({event:event(),githubToken:'fixture',secret,now,fetchImpl:async()=>++n===1?{ok:true,json:async()=>pr()}:{status,json:async()=>response}});}
test('new admission exposes durable task and immediate scheduling',async()=>assert.deepEqual(await runReceipt(),{status:'admitted-not-executed',taskId:'9673',immediateScheduled:true}));
test('fallback scheduling is explicitly not immediate',async()=>assert.deepEqual(await runReceipt({...receipt,taskId:'9673',immediateScheduled:false}),{status:'admitted-not-executed',taskId:'9673',immediateScheduled:false}));
for(const [name,patch] of Object.entries({missingId:{taskId:undefined},zeroId:{taskId:0},unsafeId:{taskId:Number.MAX_SAFE_INTEGER+1},badId:{taskId:'abc'},missingScheduling:{immediateScheduled:undefined},badScheduling:{immediateScheduled:'true'}}))test('reject malformed admission '+name,async()=>assert.rejects(runReceipt({...receipt,...patch}),/admission-unverified/));
test('duplicate cannot claim immediate execution',async()=>assert.rejects(runReceipt({schema:receipt.schema,ok:true,status:'duplicate-delivery',immediateScheduled:true},200),/admission-unverified/));
test('duplicate returns no new task',async()=>assert.deepEqual(await runReceipt({schema:receipt.schema,ok:true,status:'duplicate-delivery',immediateScheduled:false},200),{status:'duplicate-delivery',immediateScheduled:false}));
