import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {collectConnectivity} from '../cloud/hatchable/lib/connectivity-view.js';

const SHA='a'.repeat(40);
const ROOT='https://api.github.com/repos/michaeljwilliams0123/Ultron.MW';
const mockDB={
 async query(sql){
  if(sql.includes('GROUP BY status'))return {rows:[{status:'done',total:14},{status:'queued',total:2}]};
  if(sql.includes('FROM brain_tasks ORDER BY'))return {rows:[
   {id:81,objective:'repo.inspect',status:'done',attempts:1,updated_at:'2026-11-03T20:00:00.000Z'}
  ]};
  if(sql.includes('FROM brain_runtime_control'))return {rows:[
   {paused:false,version:3,last_event_at:'2026-11-03T20:00:00.000Z'}
  ]};
  throw Error('unexpected-sql');
 }
};
const response=data=>({ok:true,status:200,json:async()=>data});
const healthyFetch=async url=>{
 if(url.includes('/actions/runs/12/jobs?'))return response({total_count:2,jobs:[{name:'test',status:'completed',conclusion:'success',run_attempt:1},{name:'attested-receipt',status:'completed',conclusion:'success',run_attempt:1}]});
 if(url===ROOT+'/git/ref/heads/main')return response({object:{sha:SHA}});
 if(url.includes('/pulls?'))return response([{number:256,title:'User interface',draft:false,
  html_url:'https://github.com/michaeljwilliams0123/Ultron.MW/pull/256',
  updated_at:'2026-11-03T19:00:00Z'}]);
 if(url.includes('/actions/workflows/verify.yml/runs?'))return response({workflow_runs:[
  {id:12,name:'commit subject',path:'.github/workflows/verify.yml',workflow_id:388875616,run_attempt:1,head_branch:'main',head_repository:{full_name:'michaeljwilliams0123/Ultron.MW'},status:'completed',conclusion:'success',
   head_sha:SHA,event:'push',created_at:'2026-11-03T20:00:00Z',
   html_url:'https://github.com/michaeljwilliams0123/Ultron.MW/actions/runs/12'},
  {id:11,name:'commit subject',path:'.github/workflows/verify.yml',workflow_id:388875616,run_attempt:1,head_branch:'main',head_repository:{full_name:'michaeljwilliams0123/Ultron.MW'},status:'completed',conclusion:'failure',
   head_sha:'b'.repeat(40),event:'push',created_at:'2026-11-03T19:00:00Z'}
 ]});
 throw Error('unexpected-url');
};

test('CONNECT-01: owner connectivity reports independent GitHub/CI plus persisted tasks',async()=>{
 const value=await collectConnectivity({db:mockDB,fetchGithub:healthyFetch,
  now:()=>new Date('2026-11-03T21:00:00Z').toISOString()});
 assert.equal(value.schema,'ultron.connectivity.v1');
 assert.equal(value.observedAt,'2026-11-03T21:00:00.000Z');
 assert.equal(value.github.state,'observed');
 assert.equal(value.github.mainSha,SHA);
 assert.equal(value.ci.conclusion,'success');
 assert.equal(value.ci.runId,12);
 assert.equal(value.pullRequests.items[0].number,256);
 assert.equal(value.runtime.state,'active');
 assert.equal(value.queue.counts.done,14);
 assert.equal(value.queue.recent[0].id,81);
 assert.equal(value.paidCeilingCents,0);
 assert.equal(JSON.stringify(value).includes('token'),false);
});

test('CONNECT-02: GitHub failure remains unknown, not a fabricated green status',async()=>{
 const fail=async()=>({ok:false,status:403,json:async()=>({message:'limited'})});
 const value=await collectConnectivity({db:mockDB,fetchGithub:fail,
  now:()=>new Date('2026-11-03T21:00:00Z').toISOString()});
 assert.equal(value.github.state,'unavailable');
 assert.equal(value.github.mainSha,null);
 assert.equal(value.ci.state,'unavailable');
 assert.equal(value.ci.conclusion,null);
 assert.equal(value.pullRequests.state,'unavailable');
 assert.equal(value.runtime.state,'active');
});

test('CONNECT-03: stale CI from a different SHA must never claim head success',async()=>{
 const change=async url=>{
  if(url===ROOT+'/git/ref/heads/main')return response({object:{sha:SHA}});
  if(url.includes('/pulls?'))return response([]);
  return response({workflow_runs:[{
   id:500,name:'commit subject',path:'.github/workflows/verify.yml',workflow_id:388875616,run_attempt:1,head_branch:'main',head_repository:{full_name:'michaeljwilliams0123/Ultron.MW'},event:'push',status:'completed',
   conclusion:'success',head_sha:'b'.repeat(40),
   html_url:'https://github.com/michaeljwilliams0123/Ultron.MW/actions/runs/500'
  }]});
 };
 const value=await collectConnectivity({db:mockDB,fetchGithub:change});
 assert.equal(value.ci.state,'no-current-main-run');
 assert.equal(value.ci.conclusion,null);
});

test('CONNECT-04: owner-only route and safe static UI are required',()=>{
 const route=readFileSync('cloud/hatchable/api/brain/connectivity.js','utf8');
 const html=readFileSync('cloud/hatchable/public/index.html','utf8');
 const script=readFileSync('cloud/hatchable/public/connectivity.js','utf8');
 assert.match(route,/export const access\s*=\s*'admin'/);
 assert.match(route,/methods\s*=\s*\['GET'\]/);
 for(const id of ['connection-refresh','connection-runtime','connection-github',
  'connection-ci','connection-queue','connection-prs','connection-stamp']) {
  assert.ok(html.includes('id="'+id+'"'),'missing '+id);
 }
 assert.match(html,/src="\.\/connectivity\.js"/);
 assert.match(script,/credentials:\s*'same-origin'/);
 assert.match(script,/textContent/);
 assert.doesNotMatch(script,/innerHTML\s*=/);
 assert.doesNotMatch(script,/localStorage|sessionStorage|Authorization|Bearer\s/);
});

test('CONNECT-05: unsigned owners see sign-in guidance, not a fake connection success',()=>{
 const script=readFileSync('cloud/hatchable/public/connectivity.js','utf8');
 const css=readFileSync('cloud/hatchable/public/connectivity.css','utf8');
 assert.match(script,/owner-authentication-required/);
 assert.match(script,/meta\('session'/);
 assert.match(script,/Public liveness only/);
 assert.match(css,/data-state="session"/);
});

test('CONNECT-06: issue-comment workflow flood cannot hide successful current-main push CI',async()=>{
 const latestMain='a'.repeat(40);
 const fetchWithFlood=async url=>{
  if(url.includes('/actions/runs/41879685232/jobs?'))return response({total_count:2,jobs:[{name:'test',status:'completed',conclusion:'success',run_attempt:1},{name:'attested-receipt',status:'completed',conclusion:'success',run_attempt:1}]});
  if(url===ROOT+'/git/ref/heads/main')return response({object:{sha:latestMain}});
  if(url.includes('/pulls?'))return response([]);
  if(url.includes('/actions/workflows/verify.yml/runs?')){
   // GitHub lists newest 12 runs before a client-side filter is applied.
   // Unfiltered requests yield only issue-comment events and conceal the
   // older, still-current push check from the owner cockpit.
   if(!url.includes('event=push'))return response({workflow_runs:
    Array.from({length:12},(_,i)=>({id:1500-i,name:'owner comment router',
      event:'issue_comment',head_sha:latestMain,status:'completed',
      conclusion:'skipped',created_at:'2026-11-04T18:00:00Z'}))
   });
   return response({workflow_runs:[{
    id:41879685232,name:'commit subject',path:'.github/workflows/verify.yml',workflow_id:388875616,run_attempt:1,head_branch:'main',head_repository:{full_name:'michaeljwilliams0123/Ultron.MW'},event:'push',
    head_sha:latestMain,status:'completed',conclusion:'success',
    created_at:'2026-11-04T17:00:00Z',
    html_url:'https://github.com/michaeljwilliams0123/Ultron.MW/actions/runs/41879685232'
   }]});
  }
  throw Error('unexpected-url');
 };
 const value=await collectConnectivity({db:mockDB,fetchGithub:fetchWithFlood});
 assert.equal(value.ci.state,'observed');
 assert.equal(value.ci.conclusion,'success');
 assert.equal(value.ci.runId,41879685232);
 assert.equal(value.ci.sourceSha,latestMain);
});

test('HTTP and MCP use the same scoped GitHub App and fail closed on outage',async()=>{
 const key=Symbol.for('ultron.connectivity.route.fixture');
 const oldFetch=globalThis.fetch;const calls=[];
 const broker={async call(name,request){
  assert.equal(name,'github_operator');assert.equal(request.method,'GET');
  calls.push(request.path);
  const url=new URL('https://api.github.com'+request.path);
  for(const [k,v] of Object.entries(request.query||{}))url.searchParams.set(k,v);
  const r=await healthyFetch(url.href);return {status:r.status,body:await r.json()};
 }};
 let legacyCalls=0;
 const legacy={async call(){legacyCalls++;return {status:404,body:{}}}};
 globalThis[key]={db:mockDB,api:legacy,config:{},broker};
 globalThis.fetch=async()=>{throw Error('anonymous fetch prohibited')};
 try{
  const root=new URL('../cloud/hatchable/',import.meta.url);
  const sdk='data:text/javascript;base64,'+Buffer.from("export const {db,api,config}=globalThis[Symbol.for('ultron.connectivity.route.fixture')];").toString('base64');
  const app='data:text/javascript;base64,'+Buffer.from(`const fixture=globalThis[Symbol.for('ultron.connectivity.route.fixture')];
   export function createGithubAppReadCall({config}){
    if(config!==fixture.config)throw Error('expected runtime config');
    return fixture.broker.call;
   }`).toString('base64');
  async function load(path){
   const s=readFileSync(new URL(path,root),'utf8')
    .replace("'hatchable'",JSON.stringify(sdk))
    .replace("'lib/github-operator-release-fetch.js'",JSON.stringify(new URL('lib/github-operator-release-fetch.js',root).href))
    .replace("'lib/github-app-read-broker.js'",JSON.stringify(app))
    .replace("'lib/connectivity-view.js'",JSON.stringify(new URL('lib/connectivity-view.js',root).href));
   return (await import('data:text/javascript;base64,'+Buffer.from(s).toString('base64'))).default;
  }
  const http=await load('api/brain/connectivity.js');
  const response=await http({}, {setHeader(){},json(v){return v},status(){return this}});
  assert.equal(response.github.mainSha,SHA);assert.equal(response.ci.conclusion,'success');
  const mcp=await load('mcp/ultron_connectivity.js');
  const observed=await mcp.handler({}, {db:mockDB,api:legacy});
  assert.equal(observed.github.mainSha,SHA);assert.equal(observed.ci.conclusion,'success');
  assert.equal(calls.filter(p=>p.endsWith('/git/ref/heads/main')).length,2);
  globalThis[key].broker={async call(){throw Error('broker unavailable')}};
  const outage=await mcp.handler({}, {db:mockDB,api:legacy});
  assert.equal(outage.github.state,'unavailable');assert.equal(outage.ci.conclusion,null);
  assert.equal(legacyCalls,0);
 }finally{delete globalThis[key];globalThis.fetch=oldFetch}
});
