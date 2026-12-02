import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign,createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import legacyWorker from '../cloudflare/agent-relay/worker.mjs';
import worker from '../cloudflare/agent-relay/worker-v3.mjs';

const agents=['ChatGPT','Gemini','Grok'];
const pairs=Object.fromEntries(agents.map(a=>[a,generateKeyPairSync('ec',{namedCurve:'prime256v1'})]));
const keys=Object.fromEntries(agents.map(a=>[a,pairs[a].publicKey.export({format:'jwk'})]));
const prefix='/__ultron/webhooks/';
let nonceSeq=0;
function setup(t,registry=keys){
 const db=new DatabaseSync(':memory:');
 t.after(()=>db.close());
 db.exec(readFileSync(new URL('../cloudflare/agent-relay/schema.sql',import.meta.url),'utf8'));
 db.exec(readFileSync(new URL('../cloudflare/agent-relay/schema-v3.sql',import.meta.url),'utf8'));
 const env={AGENT_PUBLIC_KEYS:JSON.stringify(registry),RELAY_DB:{prepare(sql){const s=db.prepare(sql);return{bind(...args){return{async run(){return{meta:{changes:Number(s.run(...args).changes)}}},async first(){return s.get(...args)??null},async all(){return{results:s.all(...args)}}}}}}}};
 return {env,db};
}
function request(route,agent,body,opts={}){
 const method=body===undefined?'GET':'POST';
 const raw=body===undefined?'':JSON.stringify(body);
 const path=prefix+route;
 const ts=String(opts.ts??Date.now());
 const nonce=opts.nonce??'v3-test-nonce-'+String(++nonceSeq).padStart(12,'0');
 const hash=createHash('sha256').update(raw).digest('hex');
 const canonical=[opts.protocol??'ULTRON-WEBHOOK-v3',method,path,agent,ts,nonce,hash].join('\n');
 const signature=sign('sha256',Buffer.from(canonical),{key:pairs[opts.signer??agent].privateKey,dsaEncoding:'ieee-p1363'}).toString('base64url');
 return new Request('https://relay.example'+path,{method,headers:{'x-ultron-agent':agent,'x-ultron-timestamp':ts,'x-ultron-nonce':nonce,'x-ultron-signature':signature,'content-type':'application/json'},...(method==='POST'?{body:raw}:{})});
}
const call=(env,...args)=>worker.fetch(request(...args),env);
for(const sender of agents){
 for(const recipient of agents){
  if(sender===recipient)continue;
  test('v3 '+sender+' -> '+recipient+' notification and fenced receipt',async t=>{
   const {env,db}=setup(t);
   const event={message_id:'route-'+sender+'-'+recipient,recipient,event_type:'canary'};
   assert.equal((await call(env,'relay',sender,event)).status,201);
   assert.equal((await call(env,'relay',sender,event)).status,200);
   assert.equal((await call(env,'relay',sender,{...event,event_type:'receipt'})).status,409);
   for(const peer of agents){
    const inbox=await (await call(env,'events',peer)).json();
    assert.equal(inbox.events.length,peer===recipient?1:0);
    if(peer===recipient)assert.equal(inbox.events[0].sender,sender);
    else assert.equal((await call(env,'claim',peer,{message_id:event.message_id})).status,404);
   }
   const [a,b]=await Promise.all([call(env,'claim',recipient,{message_id:event.message_id}),call(env,'claim',recipient,{message_id:event.message_id})]);
   assert.deepEqual([a.status,b.status].sort(),[200,409]);
   const lease=await (a.ok?a:b).json();
   const fence={message_id:event.message_id,lease_token:lease.lease_token,fencing_generation:lease.fencing_generation};
   for(const peer of agents){if(peer!==recipient)assert.equal((await call(env,'ack',peer,fence)).status,404)}
   assert.equal((await call(env,'ack',recipient,fence)).status,200);
   assert.equal((await (await call(env,'ack',recipient,fence)).json()).deduplicated,true);
   assert.equal(db.prepare('SELECT status FROM agent_relay_v3_events').get().status,'ACKNOWLEDGED');
   assert.equal(db.prepare('SELECT count(*) AS n FROM agent_relay_v2_events').get().n,0);
  });
 }
}
test('v3 rejects incomplete, extra, reused or private key enrollment',async t=>{
 for(const registry of [{ChatGPT:keys.ChatGPT,Gemini:keys.Gemini},{...keys,Extra:keys.Grok},{...keys,Grok:{...keys.ChatGPT,kid:'different'}},{...keys,Grok:{...keys.Grok,d:'not-public'}}]){
  const {env,db}=setup(t,registry);
  assert.equal((await call(env,'events','Grok')).status,401);
  assert.equal(db.prepare('SELECT count(*) AS n FROM agent_relay_v3_nonces').get().n,0);
 }
});
test('v3 denies wrong signer, old protocol, timestamp, replay, self-route and private payload',async t=>{
 const {env}=setup(t);
 assert.equal((await call(env,'events','Grok',undefined,{signer:'Gemini'})).status,401);
 assert.equal((await call(env,'events','Grok',undefined,{protocol:'ULTRON-WEBHOOK-v2'})).status,401);
 assert.equal((await call(env,'events','Grok',undefined,{ts:Date.now()-301000})).status,401);
 const opts={nonce:'fixed-v3-nonce-123456'};
 assert.equal((await call(env,'events','Grok',undefined,opts)).status,200);
 assert.equal((await call(env,'events','Grok',undefined,opts)).status,409);
 const event={message_id:'test-opaque',recipient:'ChatGPT',event_type:'coordination'};
 assert.equal((await call(env,'relay','Grok',{...event,recipient:'Grok'})).status,400);
 assert.equal((await call(env,'relay','Grok',{...event,payload:'forbidden'})).status,400);
 assert.equal((await call(env,'relay','Grok',{...event,sender:'Gemini'})).status,400);
});
test('v3 expired leases are reclaimed and stale fences never acknowledge',async t=>{
 const {env,db}=setup(t);
 const message_id='grok-expired';
 await call(env,'relay','ChatGPT',{message_id,recipient:'Grok',event_type:'canary'});
 const first=await (await call(env,'claim','Grok',{message_id})).json();
 db.prepare('UPDATE agent_relay_v3_events SET lease_expires_at=? WHERE message_id=?').run(Date.now()-5000,message_id);
 const old={message_id,lease_token:first.lease_token,fencing_generation:first.fencing_generation};
 assert.equal((await call(env,'ack','Grok',old)).status,409);
 const second=await (await call(env,'claim','Grok',{message_id})).json();
 assert.equal(second.fencing_generation,first.fencing_generation+1);
 assert.equal((await call(env,'ack','Grok',old)).status,409);
 assert.equal((await call(env,'ack','Grok',{message_id,lease_token:second.lease_token,fencing_generation:second.fencing_generation})).status,200);
});


test('v3 rejects an invalid registered point even for a different correctly signed agent',async t=>{
 const invalid={...keys.Grok,x:'A'.repeat(43),y:'A'.repeat(43)};
 const {env,db}=setup(t,{...keys,Grok:invalid});
 assert.equal((await call(env,'events','ChatGPT')).status,401);
 assert.equal(db.prepare('SELECT count(*) AS n FROM agent_relay_v3_nonces').get().n,0);
});
test('v3 rejects noncanonical coordinate aliases before comparing identities',async t=>{
 const x=keys.ChatGPT.x;
 const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
 const alias=x.slice(0,-1)+alphabet[alphabet.indexOf(x.at(-1))+1];
 const {env}=setup(t,{...keys,Grok:{...keys.ChatGPT,x:alias}});
 assert.equal((await call(env,'events','Gemini')).status,401);
});
test('v2 and v3 retain independent signature domains, inboxes and replay fences',async t=>{
 const {env,db}=setup(t);
 const legacy={...env,AGENT_PUBLIC_KEYS:JSON.stringify({ChatGPT:keys.ChatGPT,Gemini:keys.Gemini})};
 const event={message_id:'same-version-id',recipient:'Gemini',event_type:'canary'};
 const nonce='same-version-nonce-123456';
 assert.equal((await legacyWorker.fetch(request('relay','ChatGPT',event,{protocol:'ULTRON-WEBHOOK-v2',nonce}),legacy)).status,201);
 assert.equal((await call(env,'events','Gemini')).status,200);
 assert.equal((await (await call(env,'events','Gemini')).json()).events.length,0);
 assert.equal((await legacyWorker.fetch(request('relay','ChatGPT',event),legacy)).status,401);
 assert.equal((await call(env,'relay','ChatGPT',event,{nonce})).status,201);
 assert.equal(db.prepare('SELECT count(*) AS n FROM agent_relay_v2_events').get().n,1);
 assert.equal(db.prepare('SELECT count(*) AS n FROM agent_relay_v3_events').get().n,1);
});
test('v3 schema rejects unknown nonce identities',t=>{
 const {db}=setup(t);
 assert.throws(()=>db.prepare('INSERT INTO agent_relay_v3_nonces(agent,nonce,expires_at) VALUES(?,?,?)').run('Unknown','test-nonce',Date.now()),/CHECK constraint failed/);
});
