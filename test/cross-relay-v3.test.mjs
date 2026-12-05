import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../cloudflare/agent-relay/cross-relay-v3.mjs';
const host='https://relay.example';
const headers=agent=>({'x-ultron-agent':agent,'x-ultron-timestamp':'1796182724047','x-ultron-nonce':'a'.repeat(16),'x-ultron-signature':'b'.repeat(86)});
const make=(agent,path='/__ultron/webhooks/relay',method='POST',body=' {"message_id":"opaque-id"} ' )=>new Request(host+path,{method,headers:headers(agent),...(method==='POST'?{body}: {})});
for(const agent of ['ChatGPT','Gemini','Grok']) test(agent+': exact request forwarded only to fixed v3 service',async()=>{
 const req=make(agent);let count=0;
 const response=await worker.fetch(req,{SIGNED_STAGING_V3:{fetch:async r=>{count++;assert.equal(r,req);assert.equal(await r.text(),' {"message_id":"opaque-id"} ');return new Response('upstream',{status:201})}},SIGNED_STAGING:{fetch:()=>assert.fail('v2 fallback')}});
 assert.equal(response.status,201);assert.equal(await response.text(),'upstream');assert.equal(count,1);
});
test('signed query and upstream rejection preserved',async()=>{const req=make('Grok','/__ultron/webhooks/events?recipient=Grok&status=RECEIVED','GET');const response=await worker.fetch(req,{SIGNED_STAGING_V3:{fetch:r=>{assert.equal(r.url,req.url);return new Response('denied',{status:403})}}});assert.equal(response.status,403)});
test('unknown agent, missing headers, wrong method, legacy routes never forward',async()=>{const env={SIGNED_STAGING_V3:{fetch:()=>assert.fail('unexpected forward')}};for(const [r,status] of [[make('Other'),401],[new Request(host+'/__ultron/webhooks/relay',{method:'POST'}),401],[make('ChatGPT','/__ultron/webhooks/relay','GET'),405],[make('Grok','/relay'),503],[make('Grok','/unknown'),404]])assert.equal((await worker.fetch(r,env)).status,status)});
test('no v2 fallback on absent or failed v3',async()=>{for(const env of [{SIGNED_STAGING:{fetch:()=>assert.fail('v2 fallback')}},{SIGNED_STAGING_V3:{fetch:()=>{throw Error('offline')}},SIGNED_STAGING:{fetch:()=>assert.fail('v2 fallback')}}])assert.equal((await worker.fetch(make('ChatGPT'),env)).status,503)});
test('health checks v3 table and v3 service, not generic DB connectivity',async()=>{let sql;const env={DB:{prepare:s=>{sql=s;return {first:async()=>null}}},SIGNED_STAGING_V3:{fetch:()=>assert.fail('health dispatched')}};assert.equal((await worker.fetch(new Request(host+'/health'),env)).status,200);assert.match(sql,/agent_relay_v3_events/);assert.equal((await worker.fetch(new Request(host+'/health'),{...env,SIGNED_STAGING_V3:undefined})).status,503)});
test('card advertises v3 and does not claim production execution',async()=>{const r=await worker.fetch(new Request(host+'/.well-known/agent.json'),{});const card=await r.json();assert.equal(card.authentication,'ULTRON-WEBHOOK-v3/P-256');assert.equal(card.production_execution,false)});
