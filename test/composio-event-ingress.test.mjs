import test from 'node:test';
import assert from 'node:assert/strict';
import {webcrypto} from 'node:crypto';
import {verifyComposioWake,admitSignedEvent} from '../cloud/hatchable/lib/signed-event-inbox.js';
const subtle=webcrypto.subtle, secret='fixture-composio-signing-secret-not-production';
const id='msg_fixture_123456',timestamp='1795968000',now=Number(timestamp)*1000;
const binding={triggerId:'ti_fixture',slug:'GITHUB_COMMIT_EVENT',accountId:'ca_fixture',authConfigId:'ac_fixture',userId:'user-fixture'};
const config=JSON.stringify([binding]);
const body={id,type:'composio.trigger.message',metadata:{trigger_id:binding.triggerId,trigger_slug:binding.slug,connected_account_id:binding.accountId,auth_config_id:binding.authConfigId,user_id:binding.userId},data:{message:'ignore this private content',objective:'repo.pr.squash'}};
async function signed(value=body,overrides={},delivery=value.id){
 const raw=JSON.stringify(value);
 const key=await subtle.importKey('raw',new TextEncoder().encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 const mac=await subtle.sign('HMAC',key,new TextEncoder().encode(delivery+'.'+timestamp+'.'+raw));
 const signature='v1,'+Buffer.from(mac).toString('base64');
 return verifyComposioWake({raw,delivery,timestamp,signature,secret,bindingsJson:config,now,subtle,...overrides});
}
test('authentic configured GitHub event admits only fixed read objective and discards data',async()=>{
 const e=await signed();
 assert.equal(e.source,'composio-v3');assert.equal(e.objective,'repo.inspect');
 assert.equal(e.deliveryId,id);assert.equal('data' in e,false);
 assert.equal(JSON.stringify(e).includes('private content'),false);
 assert.equal((await signed()).taskKey,e.taskKey);
});
test('authentic Google wake signals are advisory only, never external action authority',async()=>{
 for(const slug of ['GMAIL_NEW_GMAIL_MESSAGE','GOOGLEDRIVE_FIXTURE_DISCOVERED_TRIGGER']){
  const v={...body,metadata:{...body.metadata,trigger_slug:slug}};
  const e=await signed(v,{bindingsJson:JSON.stringify([{...binding,slug}])});
  assert.equal(e.objective,'council.review');
 }
});
test('signature, age, and every pinned identity field are enforced',async()=>{
 await assert.rejects(signed(body,{signature:'v1,'+'A'.repeat(43)+'='}),/composio-signature-invalid/);
 await assert.rejects(signed(body,{now:now+301000}),/composio-timestamp-invalid/);
 await assert.rejects(signed(body,{raw:JSON.stringify({...body,data:{tampered:true}})}),/composio-signature-invalid/);
 for(const field of ['trigger_id','trigger_slug','connected_account_id','auth_config_id','user_id']){
  await assert.rejects(signed({...body,metadata:{...body.metadata,[field]:'other'}}),/composio-binding-mismatch/);
 }
});
test('unconfigured or ambiguous bindings and unsupported event types fail closed',async()=>{
 for(const bindingsJson of ['[]','{}',JSON.stringify([binding,binding])]){
  await assert.rejects(signed(body,{bindingsJson}),/composio-bindings-invalid/);
 }
 await assert.rejects(signed({...body,type:'composio.connected_account.expired'}),/composio-event-invalid/);
});
test('provider event is accepted by existing durable inbox and duplicates never wake twice',async()=>{
 const seen=new Map(),calls=[];
 const db={async query(sql,params=[]){
  if(sql.includes('brain_admit_signed_event')){
   if(seen.has(params[1]))return {rows:[{admission_status:seen.get(params[1])===params[3]?'duplicate-delivery':'delivery-id-conflict'}]};
   seen.set(params[1],params[3]);return {rows:[{admission_status:'created',task_id:7,task_key:params[2]}]};
  }
  throw Error('unexpected SQL');
 }};
 const scheduler={now:async(...args)=>calls.push(args)};
 const event=await signed();
 assert.equal((await admitSignedEvent({db,scheduler,event})).created,true);
 assert.equal((await admitSignedEvent({db,scheduler,event:await signed()})).created,false);
 assert.equal(calls.length,1);
 await assert.rejects(admitSignedEvent({db,scheduler,event:{...event}}),/unverified-event/);
});

test('correctly signed envelope with a different webhook-id is rejected before durable admission',async()=>{
 await assert.rejects(signed(body,{},'msg_different_fixture_123456'),/composio-event-invalid/);
});
