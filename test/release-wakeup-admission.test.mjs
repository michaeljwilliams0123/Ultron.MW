import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {dispatchReleaseAuthorization} from '../cloudflare/edge-shield/src/release-authorization.ts';
import {readCanonicalReleaseProof as readEdge} from '../cloudflare/edge-shield/src/release-readback.ts';

const origin='https://ultron-mw-cloud.hatchable.site';
const sourceSha='a'.repeat(40);
const secret='fixture-only-'.repeat(4);
const asModule=js=>'data:text/javascript;base64,'+Buffer.from(js).toString('base64');
const auth=new URL('../cloud/hatchable/lib/release-proof-edge-auth.js',import.meta.url).href;

// Exercise the real edge signer, HTTP handler, proof projection and replay checks.
// Keep storage, upstream observations, minting and all outbound requests in memory.
async function fixture({runtime='active',lookup='missing',sha=sourceSha,ci=true,council=true,
 recorded=false,stopAtSend=false,sendVersion='10',route='release-authorization-wakeup'}={}) {
 const calls={reads:0,claims:0,mints:0,sends:0};
 const nonces=new Set();
 const config={get:async name=>name==='ORIGIN_LOCK_SECRET'?secret:null};
 const db={async query(sql,[key]=[]){
  if(sql.includes('brain_release_dispatch_windows')){
   return {rows:++calls.claims===1?[{window_id:1}]:[]};
  }
  if(sql.includes('brain_runtime_control'))return {rows:[{paused:stopAtSend,version:sendVersion}]};
  if(!sql.includes('nonces'))throw Error('unexpected query');
  if(nonces.has(key))return {rows:[]};
  nonces.add(key);
  return {rows:[{nonce:key}]};
 }};
 const imports=asModule(`
  export let db,config,readCanonicalReleaseProof,createGithubAppReadCall,readAppCredentials,mintActionsToken,fetch;
  export const bind=values=>{({db,config,readCanonicalReleaseProof,createGithubAppReadCall,
   readAppCredentials,mintActionsToken,fetch}=values)};
  // ${crypto.randomUUID()}`);
 const call=async()=>{throw Error('no provider access')};
 const {bind}=await import(imports);
 bind({db,config,createGithubAppReadCall:args=>args.config===config?call:null,
  readCanonicalReleaseProof:async ({api})=>{
   if(api.call!==call)throw Error('wrong broker');
   calls.reads++;
   return {repo:'michaeljwilliams0123/Ultron.MW',schema:'ultron.release-proof.v1',
    commitSha:sha,verified:false,observation:{runtimeState:runtime,runtimeStopVersion:10},
    driftDetails:{receiptLookupState:lookup,deploymentReceiptRecorded:recorded,
     ciVerified:ci,councilVerified:council,missingGates:['signed-deployment-receipt','independent-manifest-readback']}};
  },
  readAppCredentials:async()=>({}),
  mintActionsToken:async()=>{calls.mints++;return 'fixture'},
  fetch:async()=>{calls.sends++;return new Response(null,{status:204})}
 });
 const source=await readFile(new URL('../cloud/hatchable/api/brain/'+route+'.js',import.meta.url),'utf8');
 const js=source.replace("'lib/release-proof-edge-auth.js'",JSON.stringify(auth))
  .replace(/from '(?:hatchable|lib\/[^']+)'/g,()=> 'from '+JSON.stringify(imports));
 const handler=(await import(asModule('import {fetch} from '+JSON.stringify(imports)+';\n'+js))).default;
 let last;
 const send=async (url,init)=>{
  last=[url,init];
  let status=200;
  return handler({method:init.method,headers:init.headers,body:init.body&&JSON.parse(init.body)},
   {setHeader(){},status(code){status=code;return this},json(value){return Response.json(value,{status})}});
 };
 return {calls,send,replay:()=>send(...last),wake:()=>dispatchReleaseAuthorization({origin,secret,sourceSha,fetchImpl:send})};
}

for(const [reason,options] of [
 ['paused',{runtime:'paused'}],['no control row',{runtime:'unavailable'}],
 ['one lookup failed',{lookup:'partial-error'}],['both lookups failed',{lookup:'unavailable'}],
 ['inconsistent receipt',{recorded:true}],['unknown lookup',{lookup:null}],
 ['wrong source',{sha:'b'.repeat(40)}],['missing CI',{ci:false}],['missing Council',{council:false}]
])test('release wakeup declines before claim when '+reason,async()=>{
 const f=await fixture(options);
 assert.deepEqual(await f.wake(),{status:'not-eligible'});
 assert.deepEqual(f.calls,{reads:1,claims:0,mints:0,sends:0});
});

for(const [change,options] of [['pause',{stopAtSend:true}],['version change',{sendVersion:'12'}]])
test('a '+change+' during mint prevents the external dispatch',async()=>{
 const f=await fixture(options);
 assert.deepEqual(await f.wake(),{status:'not-eligible'});
 assert.equal(f.calls.mints,1);
 assert.equal(f.calls.sends,0);
});

test('confirmed absence dispatches once across nonce replay and repeated wakeups',async()=>{
 const f=await fixture();
 assert.equal((await f.send(origin,{method:'POST',headers:{}})).status,403);
 assert.deepEqual(await f.wake(),{status:'dispatched'});
 assert.equal((await f.replay()).status,403);
 assert.deepEqual(await f.wake(),{status:'already-admitted'});
 assert.deepEqual(f.calls,{reads:2,claims:2,mints:1,sends:1});
});

test('signed edge proof uses the broker and rejects replay before a second read',async()=>{
 const f=await fixture({route:'release-proof-edge'});
 assert.equal((await f.send(origin,{method:'GET',headers:{}})).status,403);
 const proof=await readEdge({origin,secret,fetchImpl:f.send});
 assert.equal(proof.commitSha,sourceSha);
 assert.equal(proof.verified,false);
 assert.equal((await f.replay()).status,403);
 assert.deepEqual(f.calls,{reads:1,claims:0,mints:0,sends:0});
});
