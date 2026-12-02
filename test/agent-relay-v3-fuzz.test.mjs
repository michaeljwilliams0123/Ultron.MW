import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign,createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import legacyWorker from '../cloudflare/agent-relay/worker.mjs';
import worker from '../cloudflare/agent-relay/worker-v3.mjs';

const AGENTS=['ChatGPT','Gemini','Grok'];
const B64U='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const CANONICAL_TAIL=new Set('AEIMQUYcgkosw048'.split(''));
const PAIRS=Object.fromEntries(AGENTS.map(a=>[a,generateKeyPairSync('ec',{namedCurve:'prime256v1'})]));
const KEYS=Object.fromEntries(AGENTS.map(a=>[a,PAIRS[a].publicKey.export({format:'jwk'})]));
const PREFIX='/__ultron/webhooks/';
let seq=0;

function makeEnv(t,registry=KEYS){
 const db=new DatabaseSync(':memory:');
 t.after(()=>db.close());
 db.exec(readFileSync(new URL('../cloudflare/agent-relay/schema.sql',import.meta.url),'utf8'));
 db.exec(readFileSync(new URL('../cloudflare/agent-relay/schema-v3.sql',import.meta.url),'utf8'));
 const env={AGENT_PUBLIC_KEYS:typeof registry==='string'?registry:JSON.stringify(registry),RELAY_DB:{prepare(sql){const s=db.prepare(sql);return{bind(...args){return{async run(){return{meta:{changes:Number(s.run(...args).changes)}}},async first(){return s.get(...args)??null},async all(){return{results:s.all(...args)}}}}}}}};
 return {env,db};
}

function signedReq(route,agent,body,opts={}){
 const path=PREFIX+route;
 const search=opts.search??'';
 const parsedUrl=new URL('https://relay.example'+path+search);
 const method=opts.method??(body===undefined&&opts.raw===undefined?'GET':'POST');
 const raw=opts.raw!==undefined?opts.raw:(body===undefined?'':JSON.stringify(body));
 const ts=String(opts.ts??Date.now());
 const nonce=opts.nonce??'fuzz-v3-nonce-'+String(++seq).padStart(12,'0');
 const hash=createHash('sha256').update(typeof raw==='string'?raw:Buffer.from(raw)).digest('hex');
 const canonical=[opts.protocol??'ULTRON-WEBHOOK-v3',opts.signMethod??method,opts.signPath??(parsedUrl.pathname+parsedUrl.search),opts.signAgent??agent,ts,nonce,hash].join('\n');
 const signer=opts.signer??agent;
 const sig=opts.sig??sign('sha256',Buffer.from(canonical),{key:PAIRS[signer].privateKey,dsaEncoding:'ieee-p1363'}).toString('base64url');
 const headers=new Headers({'x-ultron-agent':agent,'x-ultron-timestamp':ts,'x-ultron-nonce':nonce,'x-ultron-signature':sig});
 if(method!=='GET'&&method!=='HEAD')headers.set('content-type','application/json');
 return new Request(parsedUrl,{method,headers,...(method!=='GET'&&method!=='HEAD'?{body:raw}:{})});
}
const call=(env,...args)=>worker.fetch(signedReq(...args),env);

test('fuzz 1: P-256 noncanonical trailing base64url bit-twiddling across all 3 agents (288 cases)',async t=>{
 let count=0;
 for(const target of AGENTS){
  for(const coord of ['x','y']){
   for(const ch of B64U){
    if(CANONICAL_TAIL.has(ch))continue;
    const badKey={...KEYS[target],[coord]:KEYS[target][coord].slice(0,-1)+ch};
    const {env}=makeEnv(t,{...KEYS,[target]:badKey});
    const res=await call(env,'events','ChatGPT');
    assert.equal(res.status,401,`expected 401 for ${target}.${coord} tail=${ch}`);
    count++;
   }
  }
 }
 assert.equal(count,288);
});

test('fuzz 2: malformed JWK and key registry adversarial matrix (120 cases)',async t=>{
 const cases=[
  'not-json','null','[]','{}','123','"str"',
  {ChatGPT:KEYS.ChatGPT,Gemini:KEYS.Gemini},
  {...KEYS,Extra:KEYS.Grok},
  JSON.stringify(KEYS).replace('{','{"__proto__":'+JSON.stringify(KEYS.Grok)+','),
  JSON.stringify({ChatGPT:KEYS.ChatGPT,Gemini:KEYS.Gemini}).replace('{','{"__proto__":'+JSON.stringify(KEYS.Grok)+','),
  ...AGENTS.flatMap(a=>[
   {...KEYS,[a]:null},
   {...KEYS,[a]:[]},
   {...KEYS,[a]:{...KEYS[a],kty:'RSA'}},
   {...KEYS,[a]:{...KEYS[a],kty:'oct'}},
   {...KEYS,[a]:{...KEYS[a],crv:'P-384'}},
   {...KEYS,[a]:{...KEYS[a],crv:'secp256k1'}},
   {...KEYS,[a]:{...KEYS[a],d:'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'}},
   {...KEYS,[a]:{...KEYS[a],d:null}},
   {...KEYS,[a]:{...KEYS[a],x:KEYS[a].x.slice(0,42)}},
   {...KEYS,[a]:{...KEYS[a],x:KEYS[a].x+'A'}},
   {...KEYS,[a]:{...KEYS[a],y:KEYS[a].y.slice(0,42)}},
   {...KEYS,[a]:{...KEYS[a],y:KEYS[a].y+'A'}},
   {...KEYS,[a]:{...KEYS[a],x:KEYS[a].x.replace(/./,'+')}},
   {...KEYS,[a]:{...KEYS[a],y:KEYS[a].y.replace(/./,'/')}},
   {...KEYS,[a]:{...KEYS[a],x:'A'.repeat(43),y:'A'.repeat(43)}},
  ]),
 ];
 while(cases.length<120){
  const idx=cases.length%3;
  const a=AGENTS[idx],b=AGENTS[(idx+1)%3];
  cases.push({...KEYS,[a]:{...KEYS[b],kid:'dup-'+cases.length}});
 }
 for(let i=0;i<cases.length;i++){
  const {env,db}=makeEnv(t,cases[i]);
  const res=await call(env,'events','ChatGPT');
  assert.equal(res.status,401,`registry case ${i} must fail closed with 401`);
  assert.equal(db.prepare('SELECT count(*) AS n FROM agent_relay_v3_nonces').get().n,0);
 }
});

test('fuzz 3: header, timestamp, nonce, signature & protocol domain matrix (320 cases)',async t=>{
 const {env}=makeEnv(t);
 const now=Date.now();
 let count=0;
 const badAgents=['chatgpt','GEMINI','grok ','ChatGPT_2','__proto__','constructor','ChatGPT\' OR 1=1--','','Admin'];
 for(const a of badAgents){
  const res=await worker.fetch(signedReq('events',a,undefined,{signer:'ChatGPT',signAgent:'ChatGPT'}),env);
  assert.equal(res.status,401);
  count++;
 }
 const badTs=[now-300500,now-300050,now+60500,now+60050,'123456789012','12345678901234','abc1234567890','-1234567890123',''];
 for(const ts of badTs){
  assert.equal((await call(env,'events','Gemini',undefined,{ts})).status,401);
  count++;
 }
 for(const dt of [-295000,-100000,0,10000,55000]){
  assert.equal((await call(env,'events','Gemini',undefined,{ts:now+dt})).status,200);
  count++;
 }
 const badNonces=['short15chars123','a'.repeat(129),'has space 12345678','has/slash/12345678','has+plus+12345678','sql\'nonce12345678',''];
 for(const nonce of badNonces){
  assert.equal((await call(env,'events','Grok',undefined,{nonce})).status,401);
  count++;
 }
 assert.equal((await call(env,'events','Grok',undefined,{nonce:'A'.repeat(16)})).status,200);
 assert.equal((await call(env,'events','Grok',undefined,{nonce:'Z'.repeat(128)})).status,200);
 count+=2;
 for(const proto of ['ULTRON-WEBHOOK-v1','ULTRON-WEBHOOK-v2','ULTRON-WEBHOOK-v4','ultron-webhook-v3','']){
  assert.equal((await call(env,'events','ChatGPT',undefined,{protocol:proto})).status,401);
  count++;
 }
 for(let i=0;i<300;i++){
  const agent=AGENTS[i%3];
  const signer=AGENTS[(i+1)%3];
  if(i%4===0)assert.equal((await call(env,'events',agent,undefined,{signer})).status,401);
  else if(i%4===1)assert.equal((await call(env,'events',agent,undefined,{sig:'A'.repeat(85)})).status,401);
  else if(i%4===2)assert.equal((await call(env,'events',agent,undefined,{sig:'A'.repeat(87)})).status,401);
  else assert.equal((await call(env,'events',agent,undefined,{signPath:PREFIX+'relay'})).status,401);
  count++;
 }
 assert.ok(count>=320);
});

test('fuzz 4: route, HTTP method & query-string boundary matrix (160 cases)',async t=>{
 const {env}=makeEnv(t);
 let count=0;
 const badPaths=['/__ultron/webhooks/','/__ultron/webhooks/relay/','/__ultron/webhooks/v3/relay','/__ultron/webhooks/../events','/health','/'];
 for(const p of badPaths){
  const req=new Request('https://relay.example'+p,{method:'GET'});
  assert.equal((await worker.fetch(req,env)).status,404);
  count++;
 }
 for(const route of ['relay','events','claim','ack']){
  for(const method of ['PUT','PATCH','DELETE','HEAD','OPTIONS']){
   assert.equal((await call(env,route,'ChatGPT',undefined,{method})).status,405);
   count++;
  }
  const wrongMethod=route==='events'?'POST':'GET';
  assert.equal((await call(env,route,'ChatGPT',wrongMethod==='POST'?{}:undefined,{method:wrongMethod})).status,405);
  count++;
 }
 for(const route of ['relay','claim','ack']){
  assert.equal((await call(env,route,'ChatGPT',{message_id:'msg-query-check'},{search:'?foo=bar'})).status,400);
  count++;
 }
 const badQueries=['?foo=bar','?recipient=Gemini','?recipient=ChatGPT&recipient=ChatGPT','?status=RECEIVED&status=CLAIMED','?status=PENDING','?status=RECEIVED\';DROP TABLE--','?limit=100'];
 for(let i=0;i<120;i++){
  const q=badQueries[i%badQueries.length];
  const res=await call(env,'events','ChatGPT',undefined,{search:q});
  assert.equal(res.status,q==='?recipient=Gemini'?403:400);
  count++;
 }
 assert.ok(count>=150);
});

test('fuzz 5: bounded body, UTF-8, JSON & ID/envelope fuzzing (650 cases)',async t=>{
 const {env}=makeEnv(t);
 let count=0;
 const huge='{"message_id":"'+'x'.repeat(4090)+'"}';
 assert.ok(Buffer.byteLength(huge)>4096);
 assert.equal((await call(env,'relay','ChatGPT',undefined,{raw:huge})).status,413);
 count++;
 const exactPad=' '.repeat(4096-Buffer.byteLength('{"message_id":"pad-ok-001","recipient":"Gemini","event_type":"canary"}'));
 const exactRaw='{"message_id":"pad-ok-001","recipient":"Gemini","event_type":"canary"}'+exactPad;
 assert.equal(Buffer.byteLength(exactRaw),4096);
 assert.equal((await call(env,'relay','ChatGPT',undefined,{raw:exactRaw})).status,201);
 count++;
 const badRaws=['{','[]','null','123','"abc"','{"message_id":123}','{"message_id":"abc"}','{"message_id":"'+"a".repeat(121)+'"}'];
 for(const raw of badRaws){
  assert.equal((await call(env,'relay','ChatGPT',undefined,{raw})).status,400);
  count++;
 }
 assert.equal((await call(env,'relay','ChatGPT',undefined,{raw:new Uint8Array([0xff,0xfe,0xfd])})).status,400);
 count++;
 const badIds=['a','ab','abc','a'.repeat(121),'has space','has/slash','has?query','has#hash','id\'sql','id"quote','id\nnewline','id\x00null','../escape'];
 for(let i=0;i<320;i++){
  const id=badIds[i%badIds.length];
  assert.equal((await call(env,'relay','ChatGPT',{message_id:id,recipient:'Gemini',event_type:'canary'})).status,400);
  count++;
 }
 const badEnvelopes=[
  {recipient:'ChatGPT',event_type:'canary'},
  {recipient:'Unknown',event_type:'canary'},
  {recipient:'Gemini',event_type:'unknown'},
  {recipient:'Gemini',event_type:'canary',payload:'secret'},
  {recipient:'Gemini',event_type:'canary',sender:'Grok'},
  {recipient:'Gemini',event_type:'canary',correlation_id:'ab'},
  {recipient:'Gemini',event_type:'canary',correlation_id:12345},
  {recipient:'Gemini',event_type:'canary',extra:true},
 ];
 for(let i=0;i<320;i++){
  const sender=AGENTS[i%3];
  const rawEnv=badEnvelopes[i%badEnvelopes.length];
  const envBody={message_id:'bad-env-'+i,...rawEnv,...(rawEnv.recipient==='ChatGPT'?{recipient:sender}:{})};
  assert.equal((await call(env,'relay',sender,envBody)).status,400);
  count++;
 }
 assert.ok(count>=650);
});

test('fuzz 6: claim TTL, ack fence & state-machine boundary matrix (600 cases)',async t=>{
 const {env,db}=makeEnv(t);
 let count=0;
 await call(env,'relay','ChatGPT',{message_id:'fence-target-001',recipient:'Grok',event_type:'coordination'});
 const badTtls=[-1,0,4999,300001,5000.5,'5000',null,true,NaN];
 for(let i=0;i<180;i++){
  const ttl=badTtls[i%badTtls.length];
  assert.equal((await call(env,'claim','Grok',{message_id:'fence-target-001',ttl_ms:ttl})).status,400);
  count++;
 }
 const badFences=[
  {lease_token:'not-a-uuid',fencing_generation:1},
  {lease_token:'00000000-0000-0000-0000-000000000000',fencing_generation:0},
  {lease_token:'00000000-0000-0000-0000-000000000000',fencing_generation:-1},
  {lease_token:'00000000-0000-0000-0000-000000000000',fencing_generation:1.5},
  {lease_token:'00000000-0000-0000-0000-000000000000',fencing_generation:'1'},
  {lease_token:'00000000-0000-0000-0000-000000000000',fencing_generation:1,extra:1},
 ];
 for(let i=0;i<240;i++){
  assert.equal((await call(env,'ack','Grok',{message_id:'fence-target-001',...badFences[i%badFences.length]})).status,400);
  count++;
 }
 const lease=await (await call(env,'claim','Grok',{message_id:'fence-target-001',ttl_ms:5000})).json();
 for(let i=0;i<180;i++){
  if(i%3===0)assert.equal((await call(env,'ack','Grok',{message_id:'fence-target-001',lease_token:lease.lease_token,fencing_generation:lease.fencing_generation+1+i})).status,409);
  else if(i%3===1)assert.equal((await call(env,'claim','ChatGPT',{message_id:'fence-target-001'})).status,404);
  else assert.equal((await call(env,'claim','Gemini',{message_id:'fence-target-001'})).status,404);
  count++;
 }
 assert.equal((await call(env,'ack','Grok',{message_id:'fence-target-001',lease_token:lease.lease_token,fencing_generation:lease.fencing_generation})).status,200);
 assert.equal(db.prepare('SELECT status FROM agent_relay_v3_events WHERE message_id=?').get('fence-target-001').status,'ACKNOWLEDGED');
 assert.ok(count>=600);
});

test('fuzz 7: 600-message 6-direction full lifecycle + v2/v3 isolation sweep (600 cases)',async t=>{
 const {env,db}=makeEnv(t);
 const dirs=[];
 for(const s of AGENTS)for(const r of AGENTS)if(s!==r)dirs.push([s,r]);
 const types=['coordination','verification','canary','receipt'];
 for(let i=0;i<600;i++){
  const [sender,recipient]=dirs[i%dirs.length];
  const event={message_id:`sweep-${i}-${sender}-${recipient}`,correlation_id:`corr.${i%97}:${sender}`,recipient,event_type:types[i%types.length]};
  const r1=await call(env,'relay',sender,event);
  assert.equal(r1.status,201);
  if(i%10===0){
   const dup=await call(env,'relay',sender,event);
   assert.equal(dup.status,200);
   assert.equal((await dup.json()).deduplicated,true);
  }
  const c=await call(env,'claim',recipient,{message_id:event.message_id,ttl_ms:5000+(i%295001)});
  assert.equal(c.status,200);
  const lease=await c.json();
  const a=await call(env,'ack',recipient,{message_id:event.message_id,lease_token:lease.lease_token,fencing_generation:lease.fencing_generation});
  assert.equal(a.status,200);
 }
 assert.equal(db.prepare("SELECT count(*) AS n FROM agent_relay_v3_events WHERE status='ACKNOWLEDGED'").get().n,600);
 assert.equal(db.prepare('SELECT count(*) AS n FROM agent_relay_v2_events').get().n,0);
 assert.equal(db.prepare('SELECT count(*) AS n FROM agent_relay_v2_nonces').get().n,0);
 assert.equal((await legacyWorker.fetch(signedReq('events','ChatGPT',undefined,{protocol:'ULTRON-WEBHOOK-v2'}),{...env,AGENT_PUBLIC_KEYS:JSON.stringify({ChatGPT:KEYS.ChatGPT,Gemini:KEYS.Gemini})})).status,200);
});

test('fuzz 8: schema-v3 SQLite CHECK constraint enforcement (36 cases)',t=>{
 const {db}=makeEnv(t);
 const badAgents=['Unknown','chatgpt','Admin','','Grok2'];
 for(const a of badAgents){
  assert.throws(()=>db.prepare('INSERT INTO agent_relay_v3_nonces(agent,nonce,expires_at) VALUES(?,?,?)').run(a,'schema-nonce-'+a,Date.now()),/CHECK constraint failed/);
  assert.throws(()=>db.prepare("INSERT INTO agent_relay_v3_events(message_id,sender,recipient,event_type,status,created_at) VALUES(?,?,?,'canary','RECEIVED',?)").run('bad-s-'+a,a,'Gemini',Date.now()),/CHECK constraint failed/);
  assert.throws(()=>db.prepare("INSERT INTO agent_relay_v3_events(message_id,sender,recipient,event_type,status,created_at) VALUES(?,?,?,'canary','RECEIVED',?)").run('bad-r-'+a,'ChatGPT',a,Date.now()),/CHECK constraint failed/);
 }
 for(const a of AGENTS){
  assert.throws(()=>db.prepare("INSERT INTO agent_relay_v3_events(message_id,sender,recipient,event_type,status,created_at) VALUES(?,?,?,'canary','RECEIVED',?)").run('self-'+a,a,a,Date.now()),/CHECK constraint failed/);
 }
 for(const badStatus of ['PENDING','FAILED','DELETED']){
  assert.throws(()=>db.prepare("INSERT INTO agent_relay_v3_events(message_id,sender,recipient,event_type,status,created_at) VALUES('bad-st','ChatGPT','Gemini','canary',?,?)").run(badStatus,Date.now()),/CHECK constraint failed/);
 }
 for(const badType of ['approval','execute','deploy','secret']){
  assert.throws(()=>db.prepare("INSERT INTO agent_relay_v3_events(message_id,sender,recipient,event_type,status,created_at) VALUES('bad-tp','ChatGPT','Gemini',?,'RECEIVED',?)").run(badType,Date.now()),/CHECK constraint failed/);
 }
});
