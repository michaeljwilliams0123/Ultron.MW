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
