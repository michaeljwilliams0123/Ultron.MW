import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign,createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import legacyWorker from '../cloudflare/agent-relay/worker.mjs';
import worker from '../cloudflare/agent-relay/worker-v3.mjs';
import gateway from '../cloudflare/agent-relay/cross-relay-v3.mjs';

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
test('fixed gateway delivers all six signed directions through the real v3 worker and recovers a lost acknowledgment', async t => {
 const {env,db}=setup(t);
 let loseAck=false;
 const gatewayEnv={
  SIGNED_STAGING_V3:{async fetch(req){
   const response=await worker.fetch(req,env);
   if(loseAck && new URL(req.url).pathname.endsWith('/ack')){
    loseAck=false;
    assert.equal(response.status,200);
    throw Error('simulated lost response after commit');
   }
   return response;
  }},
  SIGNED_STAGING:{fetch(){assert.fail('legacy fallback must never run')}},
 };
 const send=(...args)=>gateway.fetch(request(...args),gatewayEnv);
 for(const sender of agents) for(const recipient of agents){
  if(sender===recipient)continue;
  const message_id='gateway-'+sender+'-'+recipient;
  assert.equal((await send('relay',sender,{message_id,recipient,event_type:'canary'})).status,201);
  const delivery=await send('claim',recipient,{message_id});
  assert.equal(delivery.status,200);
  const claimed=await delivery.json();
  const fence={message_id,lease_token:claimed.lease_token,fencing_generation:claimed.fencing_generation};
  loseAck=true;
  assert.equal((await send('ack',recipient,fence)).status,503);
  const row=db.prepare('SELECT status FROM agent_relay_v3_events WHERE message_id=?').get(message_id);
  assert.equal(row.status,'ACKNOWLEDGED');
  const replay=await send('ack',recipient,fence);
  assert.equal(replay.status,200);
  assert.equal((await replay.json()).deduplicated,true);
 }
 const counts=db.prepare('SELECT status,count(*) AS n FROM agent_relay_v3_events GROUP BY status').all();
 assert.deepEqual(counts.map(({status,n})=>[status,n]),[['ACKNOWLEDGED',6]]);
 assert.equal(db.prepare('SELECT count(*) AS n FROM agent_relay_v2_events').get().n,0);
});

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

test('v3 rejects noncanonical signature padding bits and future timestamps',async t=>{
 const {env,db}=setup(t);
 const req=request('events','Grok');
 const origSig=req.headers.get('x-ultron-signature');
 const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
 const canonicalIndex=alphabet.indexOf(origSig.at(-1));
 assert.equal(canonicalIndex%16,0);
 for(let offset=1;offset<16;offset++){
  const alias=origSig.slice(0,-1)+alphabet[canonicalIndex+offset];
  assert.deepEqual(Buffer.from(alias,'base64url'),Buffer.from(origSig,'base64url'));
  const malleable=new Request(req,{headers:{...Object.fromEntries(req.headers),'x-ultron-signature':alias}});
  assert.equal((await worker.fetch(malleable,env)).status,401);
 }
 assert.equal((await call(env,'events','Grok',undefined,{ts:Date.now()+61000})).status,401);
 assert.equal(db.prepare('SELECT count(*) AS n FROM agent_relay_v3_nonces').get().n,0);
});

test('v3 rejects malformed UTF-8, oversized bodies, query params on POST, and invalid ttl/fence/status',async t=>{
 const {env}=setup(t);
 // Invalid UTF-8 body
 const badUtf8Bytes=Buffer.from([0xff,0xfe,0xfd]);
 const ts=String(Date.now());
 const badReq=new Request('https://relay.example/__ultron/webhooks/relay',{method:'POST',headers:{'x-ultron-agent':'Grok','x-ultron-timestamp':ts,'x-ultron-nonce':'bad-utf8-nonce-123456','x-ultron-signature':'A'.repeat(85)+'A'},body:badUtf8Bytes});
 assert.equal((await worker.fetch(badReq,env)).status,400);

 // Oversized body (> 4096 bytes)
 const bigReq=new Request('https://relay.example/__ultron/webhooks/relay',{method:'POST',headers:{'x-ultron-agent':'Grok','x-ultron-timestamp':ts,'x-ultron-nonce':'big-body-nonce-123456','x-ultron-signature':'A'.repeat(85)+'A'},body:'x'.repeat(4097)});
 assert.equal((await worker.fetch(bigReq,env)).status,413);

 // Query string on POST
 const postQueryBody=JSON.stringify({message_id:'post-query-1',recipient:'Gemini',event_type:'canary'});
 const postQueryHash=createHash('sha256').update(postQueryBody).digest('hex');
 const postQueryNonce='post-query-nonce-1234';
 const postQueryCanonical=['ULTRON-WEBHOOK-v3','POST','/__ultron/webhooks/relay?extra=1','ChatGPT',ts,postQueryNonce,postQueryHash].join('\n');
 const postQuerySig=sign('sha256',Buffer.from(postQueryCanonical),{key:pairs.ChatGPT.privateKey,dsaEncoding:'ieee-p1363'}).toString('base64url');
 const postQueryReq=new Request('https://relay.example/__ultron/webhooks/relay?extra=1',{method:'POST',headers:{'x-ultron-agent':'ChatGPT','x-ultron-timestamp':ts,'x-ultron-nonce':postQueryNonce,'x-ultron-signature':postQuerySig,'content-type':'application/json'},body:postQueryBody});
 assert.equal((await worker.fetch(postQueryReq,env)).status,400);

 // Invalid ttl_ms bounds
 for(const ttl_ms of [4999,300001,60000.5,null,'60000']){
  assert.equal((await call(env,'claim','Gemini',{message_id:'ttl-check-1',ttl_ms})).status,400);
 }

 // Invalid ack fence & premature ack before claim
 assert.equal((await call(env,'relay','ChatGPT',{message_id:'ack-edge-1',recipient:'Grok',event_type:'canary',correlation_id:'corr-1'})).status,201);
 assert.equal((await call(env,'relay','ChatGPT',{message_id:'ack-edge-1',recipient:'Grok',event_type:'canary',correlation_id:'corr-2'})).status,409);
 assert.equal((await call(env,'ack','Grok',{message_id:'ack-edge-1',lease_token:'not-a-uuid',fencing_generation:1})).status,400);
 assert.equal((await call(env,'ack','Grok',{message_id:'ack-edge-1',lease_token:'00000000-0000-4000-8000-000000000000',fencing_generation:0})).status,400);
 assert.equal((await call(env,'ack','Grok',{message_id:'ack-edge-1',lease_token:'00000000-0000-4000-8000-000000000000',fencing_generation:1})).status,409);

 // Events query filtering & invalid status/query
 const evAll=await call(env,'events','Grok');
 assert.equal(evAll.status,200);
 assert.equal((await evAll.json()).events.length,1);
 const pathRecv='/__ultron/webhooks/events?status=RECEIVED';
 const recvNonce='events-recv-nonce-1234';
 const recvHash=createHash('sha256').update('').digest('hex');
 const recvSig=sign('sha256',Buffer.from(['ULTRON-WEBHOOK-v3','GET',pathRecv,'Grok',ts,recvNonce,recvHash].join('\n')),{key:pairs.Grok.privateKey,dsaEncoding:'ieee-p1363'}).toString('base64url');
 const recvRes=await worker.fetch(new Request('https://relay.example'+pathRecv,{method:'GET',headers:{'x-ultron-agent':'Grok','x-ultron-timestamp':ts,'x-ultron-nonce':recvNonce,'x-ultron-signature':recvSig}}),env);
 assert.equal(recvRes.status,200);
 assert.equal((await recvRes.json()).events.length,1);

 const pathBad='/__ultron/webhooks/events?status=BOGUS';
 const badNonce='events-bad-nonce-12345';
 const badSig=sign('sha256',Buffer.from(['ULTRON-WEBHOOK-v3','GET',pathBad,'Grok',ts,badNonce,recvHash].join('\n')),{key:pairs.Grok.privateKey,dsaEncoding:'ieee-p1363'}).toString('base64url');
 const badStatusRes=await worker.fetch(new Request('https://relay.example'+pathBad,{method:'GET',headers:{'x-ultron-agent':'Grok','x-ultron-timestamp':ts,'x-ultron-nonce':badNonce,'x-ultron-signature':badSig}}),env);
 assert.equal(badStatusRes.status,400);
});

test('v3 rejects stale timestamps, malformed auth headers, unknown events query params, and post-ack claims',async t=>{
 const {env,db}=setup(t);
 // Stale timestamp (> PAST window) and malformed timestamps
 assert.equal((await call(env,'events','Grok',undefined,{ts:Date.now()-301000})).status,401);
 for(const badTs of ['123','12345678901234','not-a-timestamp']){
  const req=new Request('https://relay.example/__ultron/webhooks/events',{method:'GET',headers:{'x-ultron-agent':'Grok','x-ultron-timestamp':badTs,'x-ultron-nonce':'bad-ts-nonce-123456','x-ultron-signature':'A'.repeat(85)+'A'}});
  assert.equal((await worker.fetch(req,env)).status,401);
 }
 // Unknown agent and invalid nonce format
 for(const [agent,nonce] of [['Claude','valid-nonce-123456'],['Grok','short'],['Grok','bad nonce!']]){
  const req=new Request('https://relay.example/__ultron/webhooks/events',{method:'GET',headers:{'x-ultron-agent':agent,'x-ultron-timestamp':String(Date.now()),'x-ultron-nonce':nonce,'x-ultron-signature':'A'.repeat(85)+'A'}});
  assert.equal((await worker.fetch(req,env)).status,401);
 }
 assert.equal(db.prepare('SELECT count(*) AS n FROM agent_relay_v3_nonces').get().n,0);

 // Unknown query parameter on GET /events
 const ts=String(Date.now());
 const emptyHash=createHash('sha256').update('').digest('hex');
 for(const badPath of ['/__ultron/webhooks/events?unknown=1','/__ultron/webhooks/events?limit=0','/__ultron/webhooks/events?limit=101']){
  const qNonce='q-bad-'+Math.random().toString(36).slice(2,12).padEnd(10,'0');
  const qSig=sign('sha256',Buffer.from(['ULTRON-WEBHOOK-v3','GET',badPath,'Grok',ts,qNonce,emptyHash].join('\n')),{key:pairs.Grok.privateKey,dsaEncoding:'ieee-p1363'}).toString('base64url');
  const res=await worker.fetch(new Request('https://relay.example'+badPath,{method:'GET',headers:{'x-ultron-agent':'Grok','x-ultron-timestamp':ts,'x-ultron-nonce':qNonce,'x-ultron-signature':qSig}}),env);
  assert.equal(res.status,400);
 }

 // Full lifecycle: claim -> wrong-recipient claim/ack denied (opaque 404) -> ack -> post-ack claim rejected -> status=ACKNOWLEDGED filter
 assert.equal((await call(env,'relay','ChatGPT',{message_id:'post-ack-1',recipient:'Gemini',event_type:'canary'})).status,201);
 assert.equal((await call(env,'claim','Grok',{message_id:'post-ack-1',ttl_ms:30000})).status,404);
 const claimRes=await call(env,'claim','Gemini',{message_id:'post-ack-1',ttl_ms:30000});
 assert.equal(claimRes.status,200);
 const {lease_token,fencing_generation}=await claimRes.json();
 assert.equal((await call(env,'ack','Grok',{message_id:'post-ack-1',lease_token,fencing_generation})).status,404);
 assert.equal((await call(env,'ack','Gemini',{message_id:'post-ack-1',lease_token,fencing_generation})).status,200);
 assert.equal((await call(env,'claim','Gemini',{message_id:'post-ack-1',ttl_ms:30000})).status,409);

 const ackPath='/__ultron/webhooks/events?status=ACKNOWLEDGED';
 const ackNonce='events-ack-nonce-1234';
 const ackSig=sign('sha256',Buffer.from(['ULTRON-WEBHOOK-v3','GET',ackPath,'Gemini',ts,ackNonce,emptyHash].join('\n')),{key:pairs.Gemini.privateKey,dsaEncoding:'ieee-p1363'}).toString('base64url');
 const ackEvents=await worker.fetch(new Request('https://relay.example'+ackPath,{method:'GET',headers:{'x-ultron-agent':'Gemini','x-ultron-timestamp':ts,'x-ultron-nonce':ackNonce,'x-ultron-signature':ackSig}}),env);
 assert.equal(ackEvents.status,200);
 assert.equal((await ackEvents.json()).events.length,1);
});
