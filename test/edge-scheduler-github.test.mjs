import test from 'node:test';
import assert from 'node:assert/strict';
import {readSchedulerMain} from '../cloudflare/edge-shield/src/scheduler-github.ts';

const repo='michaeljwilliams0123/Ultron.MW';
const api='https://api.github.com/repos/'+repo;
const env={GITHUB_REPO:repo,GITHUB_TOKEN:'fixture-only'.repeat(4)};
const owner={id:308995719,login:'michaeljwilliams0123',type:'User'};
const metadata={owner,id:1424939667,full_name:repo,private:false,visibility:'public',default_branch:'main'};
const sha='a'.repeat(40);
const ref={ref:'refs/heads/main',object:{type:'commit',sha,url:api+'/git/commits/'+sha}};
const denied={ok:false,error:'authenticated-github-readback-unavailable'};
const noSleep=async()=>{};

test('readback binds the public repository, full main ref and SHA with fixed authenticated GETs',async()=>{
 const calls=[];
 const result=await readSchedulerMain(env,async(url,options)=>{
  calls.push({url,options});
  return Response.json(calls.length===1?metadata:ref);
 },{sleep:noSleep});
 assert.deepEqual(calls.map(c=>c.url),[api,api+'/git/ref/heads/main']);
 for(const {options} of calls){
  assert.equal(options.method,'GET');
  assert.equal(options.redirect,'manual');
  assert.equal(options.cache,'no-store');
  assert.equal(options.body,undefined);
  assert.equal(new Headers(options.headers).get('authorization'),'Bearer '+env.GITHUB_TOKEN);
 }
 assert.deepEqual(result,{ok:true,repository:repo,mainSha:sha,source:'github-api'});
});

test('no provider call for missing or malformed secret or a changed repository',async()=>{
 let calls=0;
 for(const change of [{GITHUB_TOKEN:undefined},{GITHUB_TOKEN:' '},{GITHUB_TOKEN:'a\nb'},{GITHUB_REPO:'other/repo'}])
  assert.deepEqual(await readSchedulerMain({...env,...change},async()=>{calls++},{sleep:noSleep}),denied);
 assert.equal(calls,0);
});

for(const [name,change] of [['wrong repository ID',{id:1}],['renamed repository',{full_name:'other/repo'}],
 ['private result',{private:true,visibility:'private'}],['missing private flag',{private:undefined}],
 ['missing visibility and owner',{visibility:undefined,owner:undefined}],
 ['missing owner',{owner:undefined}],['conflicting owner',{owner:{...owner,id:1}}],['inconsistent visibility',{visibility:'private'}],
 ['contradictory private flag',{private:true}],['different default branch',{default_branch:'develop'}]])
 test('rejects '+name+' before reading a ref',async()=>{
  let calls=0;
  assert.deepEqual(await readSchedulerMain(env,async()=>{calls++;return Response.json({...metadata,...change})},{sleep:noSleep}),denied);
  assert.equal(calls,1);
 });

test('omitted visibility requires a non-private repository under the exact personal account',async()=>{
 const legacy={...metadata,owner};
 delete legacy.visibility;
 const read=async data=>readSchedulerMain(env,async(url,options)=>{
  assert.equal(options.headers.Authorization,'Bearer '+env.GITHUB_TOKEN);
  return Response.json(url===api?data:ref);
 },{sleep:noSleep});
 assert.deepEqual(await read(legacy),{ok:true,repository:repo,mainSha:sha,source:'github-api'});
 for(const change of [{private:true},{private:undefined},{private:null},{private:0},
  {visibility:null},{visibility:'internal'},{visibility:'private'},{visibility:''},
  {owner:null},{owner:{...owner,id:1}},{owner:{...owner,login:'other'}},
  {owner:{...owner,type:'Organization'}},{default_branch:'other'},{id:1},{full_name:'other/repo'}])
  assert.deepEqual(await read({...legacy,...change}),denied);
});

test('wrong branch, non-commit, invalid SHA and foreign commit URL cannot become observations',async()=>{
 for(const item of [{...ref,ref:'refs/heads/main-old'},{...ref,object:{...ref.object,type:'tag'}},
  {...ref,object:{...ref.object,sha:'a'.repeat(39)}},{...ref,object:{...ref.object,url:'https://example.invalid'}}]){
  const result=await readSchedulerMain(env,async url=>Response.json(url===api?metadata:item),{sleep:noSleep});
  assert.deepEqual(result,denied);
 }
});

test('non-retryable provider errors fail closed on first attempt and stay redacted',async()=>{
 for(const bad of [()=>new Response('bad json'),
  ...[301,401,403,404,429].map(status=>()=>new Response(env.GITHUB_TOKEN,{status}))]){
  for(const failingRequest of [1,2]){
   let calls=0;
   const result=await readSchedulerMain(env,async()=>++calls===failingRequest?bad():Response.json(metadata),{sleep:noSleep});
   assert.deepEqual(result,denied);
   assert.equal(calls,failingRequest);
  }
 }
});

test('transient 5xx and network errors retry at most twice with identical authenticated headers',async()=>{
 for(const bad of [()=>new Response(env.GITHUB_TOKEN,{status:503}),()=>new Response(env.GITHUB_TOKEN,{status:500}),
  ()=>{throw Error(env.GITHUB_TOKEN)}]){
  const calls=[];
  const sleeps=[];
  const result=await readSchedulerMain(env,async(url,options)=>{
   calls.push({url,options});
   if(calls.length===1)return bad();
   return Response.json(url===api?metadata:ref);
  },{sleep:async ms=>{sleeps.push(ms)}});
  assert.deepEqual(result,{ok:true,repository:repo,mainSha:sha,source:'github-api'});
  assert.equal(calls.length,3);
  assert.deepEqual(sleeps,[200]);
  for(const {options} of calls){
   assert.equal(options.method,'GET');
   assert.equal(options.redirect,'manual');
   assert.equal(options.cache,'no-store');
   assert.equal(new Headers(options.headers).get('authorization'),'Bearer '+env.GITHUB_TOKEN);
  }
 }
});

test('persistent transient errors stop after 2 retries (3 total attempts) and stay redacted',async()=>{
 for(const bad of [()=>new Response(env.GITHUB_TOKEN,{status:502}),()=>{throw Error(env.GITHUB_TOKEN)}]){
  let calls=0;
  const sleeps=[];
  const result=await readSchedulerMain(env,async()=>{calls++;return bad()},{sleep:async ms=>{sleeps.push(ms)}});
  assert.deepEqual(result,denied);
  assert.equal(calls,3);
  assert.deepEqual(sleeps,[200,600]);
 }
});

test('pre-2026-12-22 Workers accept manual redirects but never follow them',async()=>{
 for(const status of [301,302,303,307,308]){
  let calls=0;
  const result=await readSchedulerMain(env,async(url,options)=>{
   calls++;
   if(options.redirect!=='manual')throw new TypeError('Workers redirect mode unsupported');
   return calls===1?Response.json(metadata):new Response(null,{status,headers:{Location:'https://example.invalid/redirect'}});
  },{sleep:noSleep});
  assert.deepEqual(result,denied);
  assert.equal(calls,2);
 }
});