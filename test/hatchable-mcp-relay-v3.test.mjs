import assert from 'node:assert/strict';
import {webcrypto} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import test from 'node:test';

globalThis.crypto??=webcrypto;
const source=await readFile(new URL('../cloud/hatchable/lib/mcp-relay-v3.js',import.meta.url),'utf8');
const transformed=source.replace(
 "'lib/security-adjudicator.js'",
 JSON.stringify(new URL('../cloud/hatchable/lib/security-adjudicator.js',import.meta.url).href)
);
const {
 prepareRelayNotify,prepareRelayAck,executeRelayNotify,executeRelayAck,buildRelayV3CanonicalPayload
}=await import('data:text/javascript;base64,'+Buffer.from(transformed).toString('base64'));

const keys=await webcrypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify']);
const publicJwk=await webcrypto.subtle.exportKey('jwk',keys.publicKey);
const config={get:async()=>JSON.stringify(publicJwk)};

async function signGrant(grantRequest,changes={}){
 const now=Date.now();
 const payload=JSON.stringify({
  schema:'ultron.security-grant.v1',issuer:'ultron-owner-authority',authorizedBy:'michaeljwilliams0123',
  audience:'ultron-cloud-brain',grantId:'grant-relay-v3-'+Math.random().toString(16).slice(2,10),
  policySha:'b'.repeat(64),notBefore:new Date(now-1000).toISOString(),
  expiresAt:new Date(now+60000).toISOString(),...grantRequest,...changes
 });
 const sig=await webcrypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},keys.privateKey,new TextEncoder().encode(payload));
 return {payload,signature:Buffer.from(sig).toString('base64url')};
}

function makeDb({deny=false}={}){
 const events=new Map();
 let writes=0;
 return {
  get writes(){return writes;},
  async query(sql,p){
   if(sql.includes('FROM brain_events')){
    const row=events.get(`${p[0]}:${p[1]}`);
    return {rows:row?[row]:[]};
   }
   assert.match(sql,/INSERT INTO brain_authority_grants/);
   assert.match(sql,/INSERT INTO brain_events/);
   assert.match(sql,/max_paid_cents=0/);
   assert.match(sql,/FOR SHARE/);
   writes++;
   if(deny)return {rows:[]};
   const row={receiptId:writes,resource:p[3],grantId:p[0]};
   events.set(`${p[8]}:${p[9]}`,row);
   return {rows:[{grantId:p[0],receiptId:writes}]};
  }
 };
}

test('ultron_relay_notify authorizes all 6 routes once and reuses idempotently',async()=>{
 const db=makeDb();
 const pairs=[['ChatGPT','Gemini'],['ChatGPT','Grok'],['Gemini','ChatGPT'],['Gemini','Grok'],['Grok','ChatGPT'],['Grok','Gemini']];
 for(let i=0;i<pairs.length;i++){
  const [sender,recipient]=pairs[i];
  const req={sender,recipient,messageId:`MSG-V3-ROUTE-${i}`,correlationId:'CORR-V3-01',eventType:'canary',expectedProfileVersion:14,expectedStopVersion:7};
  const prep=await prepareRelayNotify(req);
  assert.equal(prep.ok,true);
  const env=await signGrant(prep.grantRequest);
  const res=await executeRelayNotify({db,config,request:req,envelope:env});
  assert.equal(res.ok,true);
  assert.equal(res.reused,false);
  const again=await executeRelayNotify({db,config,request:req,envelope:env});
  assert.equal(again.ok,true);
  assert.equal(again.reused,true);
 }
 assert.equal(db.writes,6);
});

test('ultron_relay_notify rejects self-routes, tampered requests, and authority denials',async()=>{
 const selfPrep=await prepareRelayNotify({sender:'Grok',recipient:'Grok',messageId:'MSG-SELF-01',eventType:'canary',expectedProfileVersion:14,expectedStopVersion:7});
 assert.equal(selfPrep.ok,false);
 assert.equal(selfPrep.reason,'invalid-route');

 const req={sender:'Gemini',recipient:'ChatGPT',messageId:'MSG-TAMPER-01',eventType:'canary',expectedProfileVersion:14,expectedStopVersion:7};
 const prep=await prepareRelayNotify(req);
 const env=await signGrant(prep.grantRequest);
 const tampered=await executeRelayNotify({db:makeDb(),config,request:{...req,recipient:'Grok'},envelope:env});
 assert.equal(tampered.ok,false);
 assert.equal(tampered.reason,'grant-scope-mismatch');

 const denied=await executeRelayNotify({db:makeDb({deny:true}),config,request:req,envelope:env});
 assert.equal(denied.ok,false);
 assert.equal(denied.reason,'authority-denied');
});

test('ultron_relay_ack validates lease_token, fencing_generation, and canonical v3 payload',async()=>{
 const db=makeDb();
 const req={agent:'Grok',messageId:'MSG-ACK-01',leaseToken:'11111111-2222-4333-8444-555555555555',fencingGeneration:1,expectedProfileVersion:14,expectedStopVersion:7};
 const prep=await prepareRelayAck(req);
 assert.equal(prep.ok,true);
 const env=await signGrant(prep.grantRequest);
 const res=await executeRelayAck({db,config,request:req,envelope:env});
 assert.equal(res.ok,true);
 assert.equal(res.reused,false);

 const badLease=await prepareRelayAck({...req,leaseToken:'not-a-uuid'});
 assert.equal(badLease.ok,false);
 assert.equal(badLease.reason,'invalid-lease-token');

 const canonical=await buildRelayV3CanonicalPayload({method:'POST',pathWithQuery:'/__ultron/webhooks/ack',agent:'Grok',timestamp:1796182715222,nonce:'nonce_1234567890abcdef',body:'{}'});
 assert.match(canonical,/^ULTRON-WEBHOOK-v3\nPOST\n\/__ultron\/webhooks\/ack\nGrok\n1796182715222\nnonce_1234567890abcdef\n[a-f0-9]{64}$/);
});

test('authorization-only MCP submissions and replay cannot claim completed delivery',async()=>{
 const db=makeDb();
 const notify={sender:'ChatGPT',recipient:'Gemini',messageId:'MSG-AUTH-ONLY',eventType:'canary',expectedProfileVersion:14,expectedStopVersion:7};
 const ack={agent:'Gemini',messageId:'MSG-AUTH-ONLY',leaseToken:'11111111-2222-4333-8444-555555555555',fencingGeneration:1,expectedProfileVersion:14,expectedStopVersion:7};
 for(const [prepare,execute,request] of [[prepareRelayNotify,executeRelayNotify,notify],[prepareRelayAck,executeRelayAck,ack]]){
  const envelope=await signGrant((await prepare(request)).grantRequest);
  const first=await execute({db,config,request,envelope});
  const replay=await execute({db,config,request,envelope});
  for(const result of [first,replay]){
   assert.equal(result.ok,true);
   assert.equal(result.status,'authorized');
   assert.equal(result.dispatched,false);
   assert.equal(result.deliveryVerified,false);
  }
  assert.equal(replay.receiptId,first.receiptId);
 }
 assert.equal(db.writes,2);
});

test('two concurrently admitted distinct grants for one message create exactly one durable authorization',async t=>{
 const {PGlite}=await import('@electric-sql/pglite');
 const pg=new PGlite(); t.after(()=>pg.close());
 for(const migration of ["0001_tasks.sql","0002_events.sql","0008_admin_grants.sql","0010_runtime_stop.sql","0016_owner_autonomy_profile.sql","0057_relay_v3_authorization_dedup.sql"]){
  await pg.exec(await readFile(new URL('../cloud/hatchable/migrations/'+migration,import.meta.url),'utf8'));
 }
 await pg.query("UPDATE brain_owner_autonomy_profile SET version=14,allowed_operations=$1::jsonb WHERE id=1",[JSON.stringify(['relay.v3.notify','relay.v3.ack'])]);
 await pg.query("UPDATE brain_runtime_control SET version=7 WHERE id=1");
 let reads=0, release;
 const barrier=new Promise(r=>{release=r});
 const db={async query(sql,p){
  const result=await pg.query(sql,p);
  if(sql.includes('FROM brain_events')&&reads<2){reads++; if(reads===2)release(); await barrier;}
  return result;
 }};
 const request={sender:'ChatGPT',recipient:'Gemini',messageId:'MSG-RACE-01',eventType:'canary',expectedProfileVersion:14,expectedStopVersion:7};
 const prep=await prepareRelayNotify(request);
 const [a,b]=await Promise.all([signGrant(prep.grantRequest,{grantId:'grant-relay-race-one'}),signGrant(prep.grantRequest,{grantId:'grant-relay-race-two'})]);
 const outcomes=await Promise.all([a,b].map(envelope=>executeRelayNotify({db,config,request,envelope})));
 const events=await pg.query("SELECT count(*)::int AS n FROM brain_events WHERE event_type='mcp-relay-v3-notify-observed'");
 const grants=await pg.query("SELECT count(*)::int AS n FROM brain_authority_grants");
 assert.equal(events.rows[0].n,1,'one receipt for the logical request');
 assert.equal(grants.rows[0].n,1,'losing grant must not be consumed');
 assert.equal(outcomes.filter(x=>x.ok&&x.reused===false).length,1);
 assert.equal(outcomes.filter(x=>x.ok&&x.reused===true).length,1);
 assert.equal(outcomes[0].receiptId,outcomes[1].receiptId);
 const conflicting={...request,recipient:'Grok'};
 const different=await signGrant((await prepareRelayNotify(conflicting)).grantRequest,{grantId:'grant-relay-race-conflict'});
 const rejected=await executeRelayNotify({db,config,request:conflicting,envelope:different});
 assert.equal(rejected.ok,false);
 assert.equal(rejected.reason,'idempotency-conflict');
 const counts=await pg.query("SELECT (SELECT count(*)::int FROM brain_events) AS events,(SELECT count(*)::int FROM brain_authority_grants) AS grants");
 assert.deepEqual(counts.rows[0],{events:1,grants:1});
 await pg.query("UPDATE brain_runtime_control SET paused=true WHERE id=1");
 const fresh={...request,messageId:'MSG-STOP-01'};
 const signed=await signGrant((await prepareRelayNotify(fresh)).grantRequest,{grantId:'grant-relay-stopped-one'});
 const denied=await executeRelayNotify({db,config,request:fresh,envelope:signed});
 assert.equal(denied.ok,false);
 assert.equal(denied.reason,'authority-denied');
 assert.deepEqual((await pg.query("SELECT (SELECT count(*)::int FROM brain_events) AS events,(SELECT count(*)::int FROM brain_authority_grants) AS grants")).rows[0],{events:1,grants:1});
});

test('ultron_relay_notify and ultron_relay_ack MCP entrypoints and validation boundaries fail closed',async()=>{
 const moduleUrl='data:text/javascript;base64,'+Buffer.from(transformed).toString('base64');
 const notifySrc=(await readFile(new URL('../cloud/hatchable/mcp/ultron_relay_notify.js',import.meta.url),'utf8')).replace("'lib/mcp-relay-v3.js'",JSON.stringify(moduleUrl));
 const ackSrc=(await readFile(new URL('../cloud/hatchable/mcp/ultron_relay_ack.js',import.meta.url),'utf8')).replace("'lib/mcp-relay-v3.js'",JSON.stringify(moduleUrl));
 const notifyMod=await import('data:text/javascript;base64,'+Buffer.from(notifySrc).toString('base64'));
 const ackMod=await import('data:text/javascript;base64,'+Buffer.from(ackSrc).toString('base64'));
 assert.equal(notifyMod.access,'admin');
 assert.equal(ackMod.access,'admin');
 assert.equal(notifyMod.default.name,'ultron_relay_notify');
 assert.equal(ackMod.default.name,'ultron_relay_ack');

 // Invalid mode rejected
 assert.deepEqual(await notifyMod.default.handler({mode:'bogus',request:{}},{}),{ok:false,status:'held',reason:'invalid-mode'});
 assert.deepEqual(await ackMod.default.handler({mode:'bogus',request:{}},{}),{ok:false,status:'held',reason:'invalid-mode'});

 // Handler prepare + submit round-trip
 const db=makeDb();
 const nReq={sender:'ChatGPT',recipient:'Grok',messageId:'MSG-MCP-HANDLER-1',eventType:'verification',expectedProfileVersion:14,expectedStopVersion:7};
 const nPrep=await notifyMod.default.handler({mode:'prepare',request:nReq},{});
 assert.equal(nPrep.ok,true);
 const nEnv=await signGrant(nPrep.grantRequest);
 const nSub=await notifyMod.default.handler({mode:'submit',request:nReq,envelope:nEnv},{db,config});
 assert.equal(nSub.ok,true);
 assert.equal(nSub.dispatched,false);

 const aReq={agent:'Grok',messageId:'MSG-MCP-HANDLER-1',leaseToken:'11111111-2222-4333-8444-555555555555',fencingGeneration:1,expectedProfileVersion:14,expectedStopVersion:7};
 const aPrep=await ackMod.default.handler({mode:'prepare',request:aReq},{});
 assert.equal(aPrep.ok,true);
 const aEnv=await signGrant(aPrep.grantRequest);
 const aSub=await ackMod.default.handler({mode:'submit',request:aReq,envelope:aEnv},{db,config});
 assert.equal(aSub.ok,true);
 assert.equal(aSub.dispatched,false);

 // Normalization negative cases
 for(const bad of [null,[],'str']){
  assert.equal((await prepareRelayNotify(bad)).reason,'invalid-request');
  assert.equal((await prepareRelayAck(bad)).reason,'invalid-request');
 }
 const baseN={sender:'ChatGPT',recipient:'Gemini',messageId:'MSG-VALID-1',eventType:'canary',expectedProfileVersion:14,expectedStopVersion:7};
 assert.equal((await prepareRelayNotify({...baseN,messageId:'ab'})).reason,'invalid-message-id');
 assert.equal((await prepareRelayNotify({...baseN,correlationId:'bad id!'})).reason,'invalid-correlation-id');
 assert.equal((await prepareRelayNotify({...baseN,eventType:'unknown'})).reason,'invalid-event-type');
 assert.equal((await prepareRelayNotify({...baseN,expectedProfileVersion:0})).reason,'invalid-profile-version');
 assert.equal((await prepareRelayNotify({...baseN,expectedStopVersion:0})).reason,'invalid-stop-version');

 const baseA={agent:'Gemini',messageId:'MSG-VALID-1',leaseToken:'11111111-2222-4333-8444-555555555555',fencingGeneration:1,expectedProfileVersion:14,expectedStopVersion:7};
 assert.equal((await prepareRelayAck({...baseA,agent:'Claude'})).reason,'invalid-agent');
 assert.equal((await prepareRelayAck({...baseA,fencingGeneration:0})).reason,'invalid-fence');
 assert.equal((await prepareRelayAck({...baseA,expectedProfileVersion:1.5})).reason,'invalid-profile-version');
 assert.equal((await prepareRelayAck({...baseA,expectedStopVersion:-1})).reason,'invalid-stop-version');

 // Canonical payload & infra fail-closed checks
 await assert.rejects(()=>buildRelayV3CanonicalPayload({method:'PUT',pathWithQuery:'/__ultron/webhooks/relay',agent:'ChatGPT',timestamp:1,nonce:'n'}),/invalid-method/);
 await assert.rejects(()=>buildRelayV3CanonicalPayload({method:'POST',pathWithQuery:'/__ultron/webhooks/relay',agent:'Claude',timestamp:1,nonce:'n'}),/invalid-agent/);
 assert.equal((await executeRelayNotify({db:null,config,request:nReq,envelope:nEnv})).reason,'db-unavailable');
 assert.equal((await executeRelayAck({db,config:{get:async()=>'{bad-json'},request:aReq,envelope:aEnv})).reason,'trusted-adjudicator-key-unavailable');
});

test('executeRelayAck PGlite concurrency deduplicates same fence and isolates distinct fences',async t=>{
 const {PGlite}=await import('@electric-sql/pglite');
 const pg=new PGlite(); t.after(()=>pg.close());
 for(const migration of ["0001_tasks.sql","0002_events.sql","0008_admin_grants.sql","0010_runtime_stop.sql","0016_owner_autonomy_profile.sql","0057_relay_v3_authorization_dedup.sql"]){
  await pg.exec(await readFile(new URL('../cloud/hatchable/migrations/'+migration,import.meta.url),'utf8'));
 }
 await pg.query("UPDATE brain_owner_autonomy_profile SET version=14,allowed_operations=$1::jsonb WHERE id=1",[JSON.stringify(['relay.v3.notify','relay.v3.ack'])]);
 await pg.query("UPDATE brain_runtime_control SET version=7 WHERE id=1");
 let reads=0, release;
 const barrier=new Promise(r=>{release=r});
 const db={async query(sql,p){
  const result=await pg.query(sql,p);
  if(sql.includes('FROM brain_events')&&reads<2){reads++; if(reads===2)release(); await barrier;}
  return result;
 }};
 const req1={agent:'Grok',messageId:'MSG-ACK-RACE-1',leaseToken:'11111111-2222-4333-8444-555555555555',fencingGeneration:1,expectedProfileVersion:14,expectedStopVersion:7};
 const prep1=await prepareRelayAck(req1);
 const [g1,g2]=await Promise.all([signGrant(prep1.grantRequest,{grantId:'grant-ack-race-1'}),signGrant(prep1.grantRequest,{grantId:'grant-ack-race-2'})]);
 const outcomes=await Promise.all([g1,g2].map(envelope=>executeRelayAck({db,config,request:req1,envelope})));
 assert.equal(outcomes.filter(x=>x.ok&&x.reused===false).length,1);
 assert.equal(outcomes.filter(x=>x.ok&&x.reused===true).length,1);
 assert.equal(outcomes[0].receiptId,outcomes[1].receiptId);

 // Conflicting leaseToken for same fencingGeneration fails closed
 const conflictReq={...req1,leaseToken:'22222222-2222-4333-8444-555555555555'};
 const conflictEnv=await signGrant((await prepareRelayAck(conflictReq)).grantRequest,{grantId:'grant-ack-conflict-1'});
 const conflictRes=await executeRelayAck({db,config,request:conflictReq,envelope:conflictEnv});
 assert.equal(conflictRes.ok,false);
 assert.equal(conflictRes.reason,'idempotency-conflict');

 // Higher fencingGeneration (2) is authorized as a distinct key
 const req2={...req1,leaseToken:'33333333-2222-4333-8444-555555555555',fencingGeneration:2};
 const env2=await signGrant((await prepareRelayAck(req2)).grantRequest,{grantId:'grant-ack-fence-2'});
 const res2=await executeRelayAck({db,config,request:req2,envelope:env2});
 assert.equal(res2.ok,true);
 assert.equal(res2.reused,false);
 assert.notEqual(res2.receiptId,outcomes[0].receiptId);
 assert.deepEqual((await pg.query("SELECT (SELECT count(*)::int FROM brain_events WHERE event_type='mcp-relay-v3-ack-observed') AS events,(SELECT count(*)::int FROM brain_authority_grants) AS grants")).rows[0],{events:2,grants:2});
});
