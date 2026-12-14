import test from 'node:test';
import assert from 'node:assert/strict';
import {handleRun,findOpenDiagnosisIssue} from '../scripts/council-self-repair.mjs';
import {issueMarker} from '../src/council-self-repair.mjs';

const signature='.github/workflows/verify.yml|main|test';
function provider({loseCreate=false}={}){
  const issues=[],writes=[];
  return {issues,writes,
    async get(path){
      if(path==='/actions/runs/11')return {id:11,run_attempt:1,path:'.github/workflows/verify.yml',name:'Ultron core verification',event:'push',head_branch:'main',head_sha:'a'.repeat(40),status:'completed',conclusion:'failure',head_repository:{full_name:'michaeljwilliams0123/Ultron.MW'}};
      if(path.includes('/jobs?'))return {total_count:1,jobs:[{id:1,name:'test',conclusion:'failure',status:'completed',run_attempt:1,steps:[]}]};
      if(path.endsWith('/logs'))return 'not ok 1';
      if(path.startsWith('/issues?'))return issues.slice();
      throw Error('unexpected GET '+path);
    },
    async post(path,body){
      writes.push({path,body});
      if(path==='/issues'){
        const created={number:772+issues.length,state:'open',body:body.body,labels:body.labels};
        issues.push(created);
        if(loseCreate){loseCreate=false;throw Error('response-lost-after-accept');}
        return created;
      }
      return {};
    }
  };
}

test('accepted create with lost response reconciles without a second issue',async()=>{
  const gh=provider({loseCreate:true});
  await assert.rejects(handleRun(gh,11,{mode:'act',execute:true}),/response-lost/);
  assert.equal(gh.issues.length,1);
  await handleRun(gh,11,{mode:'act',execute:true});
  assert.equal(gh.issues.length,1);
  assert.equal(gh.writes.filter(w=>w.path==='/issues').length,1);
  assert.equal(gh.writes.at(-1).path,'/issues/772/comments');
});

test('10000 serialized duplicate wakeups retain one logical incident',async()=>{
  const gh=provider();
  for(let i=0;i<10000;i++)await handleRun(gh,11,{mode:'act',execute:true});
  assert.equal(gh.issues.length,1);
  assert.equal(gh.writes.filter(w=>w.path==='/issues').length,1);
  assert.equal(gh.writes.length,10000,'recurrence comments are not exactly-once effects');
});

test('provider inventory outage prevents mutation',async()=>{
  const gh=provider(),get=gh.get;
  gh.get=async path=>{if(path.startsWith('/issues?'))throw Error('provider-outage');return get(path);};
  await assert.rejects(handleRun(gh,11,{mode:'act',execute:true}),/provider-outage/);
  assert.equal(gh.writes.length,0);
});

test('page-boundary removal must not hide an existing canonical incident',async()=>{
  const initial=Array.from({length:100},(_,i)=>({number:i+1,state:'open',body:'other'}));
  initial.push({number:772,state:'open',body:issueMarker(signature)});
  let reads=0;
  const gh={async get(path){
    const page=Number(new URL('https://example.invalid'+path).searchParams.get('page'));
    const current=++reads===1?initial:initial.slice(1); // issue #1 closes between pages
    return current.slice((page-1)*100,page*100);
  }};
  await assert.rejects(findOpenDiagnosisIssue(gh,signature),/inventory-changed/);
});

test('adapter alone has no writer lock; workflow serialization is required',async()=>{
  const gh=provider(),get=gh.get;
  let arrived=0,release;
  const barrier=new Promise(resolve=>{release=resolve;});
  gh.get=async path=>{
    if(!path.startsWith('/issues?'))return get(path);
    const snapshot=gh.issues.slice();
    if(++arrived===2)release();
    await barrier;
    return snapshot;
  };
  await Promise.all([handleRun(gh,11,{mode:'act',execute:true}),handleRun(gh,11,{mode:'act',execute:true})]);
  assert.equal(gh.issues.length,2,'documents the adapter boundary, not a production contention proof');
});
