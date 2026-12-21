import test from 'node:test';
import assert from 'node:assert/strict';
import {readSchedulerMain} from '../cloudflare/edge-shield/src/scheduler-github.ts';

const repo='michaeljwilliams0123/Ultron.MW';
const api='https://api.github.com/repos/'+repo;
const env={GITHUB_REPO:repo,GITHUB_TOKEN:'fixture-only'.repeat(4)};
const metadata={id:1424939667,full_name:repo,private:true,default_branch:'main'};
const sha='a'.repeat(40);
const ref={ref:'refs/heads/main',object:{type:'commit',sha,url:api+'/git/commits/'+sha}};
const denied={ok:false,error:'authenticated-github-readback-unavailable'};

test('readback binds the private repository, full main ref and SHA with fixed authenticated GETs',async()=>{
 const calls=[];
 const result=await readSchedulerMain(env,async(url,options)=>{
  calls.push({url,options});
  return Response.json(calls.length===1?metadata:ref);
 });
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
  assert.deepEqual(await readSchedulerMain({...env,...change},async()=>{calls++}),denied);
 assert.equal(calls,0);
});

for(const [name,change] of [['wrong repository ID',{id:1}],['renamed repository',{full_name:'other/repo'}],
 ['public result',{private:false}],['different default branch',{default_branch:'develop'}]])
 test('rejects '+name+' before reading a ref',async()=>{
  let calls=0;
  assert.deepEqual(await readSchedulerMain(env,async()=>{calls++;return Response.json({...metadata,...change})}),denied);
  assert.equal(calls,1);
 });

test('wrong branch, non-commit, invalid SHA and foreign commit URL cannot become observations',async()=>{
 for(const item of [{...ref,ref:'refs/heads/main-old'},{...ref,object:{...ref.object,type:'tag'}},
  {...ref,object:{...ref.object,sha:'a'.repeat(39)}},{...ref,object:{...ref.object,url:'https://example.invalid'}}]){
  const result=await readSchedulerMain(env,async url=>Response.json(url===api?metadata:item));
  assert.deepEqual(result,denied);
 }
});

test('provider errors are redacted and never retried anonymously',async()=>{
 for(const bad of [()=>{throw Error(env.GITHUB_TOKEN)},()=>new Response('bad json'),
  ...[301,401,403,404,429,500].map(status=>()=>new Response(env.GITHUB_TOKEN,{status}))]){
  for(const failingRequest of [1,2]){
   let calls=0;
   const result=await readSchedulerMain(env,async()=>++calls===failingRequest?bad():Response.json(metadata));
   assert.deepEqual(result,denied);
   assert.equal(calls,failingRequest);
  }
 }
});

test('pre-2026-12-22 Workers accept manual redirects but never follow them',async()=>{
 for(const status of [301,302,303,307,308]){
  let calls=0;
  const result=await readSchedulerMain(env,async(url,options)=>{
   calls++;
   if(options.redirect!=='manual')throw new TypeError('Workers redirect mode unsupported');
   return calls===1?Response.json(metadata):new Response(null,{status,headers:{Location:'https://example.invalid/redirect'}});
  });
  assert.deepEqual(result,denied);
  assert.equal(calls,2);
 }
});