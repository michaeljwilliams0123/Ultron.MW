import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const HEAD='a'.repeat(40), BASE='b'.repeat(40);
const yaml=readFileSync(new URL('../.github/workflows/council-debate.yml',import.meta.url),'utf8');
const match=yaml.match(/- name: Extract context[^\n]*\n[\s\S]*?\n          script: \|\n([\s\S]*?)\n      - name: Run owner-first council debate/);
assert.ok(match,'trusted Council extraction step exists');
const source=match[1].split('\n').map(line=>line.replace(/^ {12}/,'')).join('\n');
const AsyncFunction=Object.getPrototypeOf(async function(){}).constructor;

async function extract({actor='michaeljwilliams0123',comment='/council',state='open',
  fork=false,sha=HEAD,base='main',wrongAttempt=false}={}) {
  const files=new Map(),exports=new Map(),warnings=[];
  let pullsRead=0;
  const repo={id:1424939667,full_name:'michaeljwilliams0123/Ultron.MW'};
  const pr={number:474,state,title:'Fix Council evidence',body:'Exact-head base consistency and release admission regression.',
    changed_files:1,head:{sha,repo:fork?{id:999,full_name:'other/fork'}:repo},
    base:{sha:BASE,ref:base,repo}};
  const checks=['test','fixed-comparison','reef-runtime-probe','attested-receipt'].map((name,i)=>{
    const id=800+i,run=name==='reef-runtime-probe'?600:500;
    return {id,name,head_sha:HEAD,app:{id:15368,slug:'github-actions'},status:'completed',conclusion:'success',
      started_at:'2026-12-03T12:00:00Z',completed_at:'2026-12-03T12:01:00Z',
      details_url:'https://github.com/'+repo.full_name+'/actions/runs/'+run+'/job/'+id};
  });
  const apiRoot='/repos/'+repo.full_name;
  const actionsRoot=apiRoot+'/actions/runs/';
  const request=async route=>{
    assert.ok(route.startsWith('GET '+actionsRoot));
    const parts=route.slice(('GET '+actionsRoot).length).split('/');
    const run=Number(parts[0]),reef=run===600;
    assert.ok([500,600].includes(run));
    if(parts.length===1)return {data:{id:run,workflow_id:reef?414195978:388875616,
      repository:repo,head_repository:repo,head_sha:HEAD,event:'pull_request',
      status:'completed',conclusion:'success',run_attempt:1}};
    assert.deepEqual(parts.slice(1),['attempts','1','jobs?per_page=100']);
    const jobs=checks.filter(row=>(row.name==='reef-runtime-probe')===reef).map(row=>({
      ...row,run_id:run,run_attempt:row.name==='test'&&wrongAttempt?2:1,
      check_run_url:'https://api.github.com'+apiRoot+'/check-runs/'+row.id
    }));
    return {data:{total_count:jobs.length,jobs}};
  };
  const github={
    request,
    rest:{
      pulls:{get:async()=>{pullsRead++;return {data:pr}},listFiles:async()=>({data:[]})},
      checks:{listForRef:async()=>({data:{total_count:checks.length,check_runs:checks}})},
      repos:{compareCommits:async()=>({data:{status:'ahead',behind_by:0,merge_base_commit:{sha:BASE}}})}
    },
    paginate:async()=>[{filename:'README.md',status:'modified',additions:1,deletions:1,patch:'@@ -1 +1 @@\n-a\n+b'}]
  };
  const context={actor,eventName:'issue_comment',repo:{owner:'michaeljwilliams0123',repo:'Ultron.MW'},
    payload:{issue:{number:474,title:'Fix Council evidence',body:'Original PR body',pull_request:{}},
      comment:{user:{login:actor},body:comment}}};
  const requireMock=(name)=>name==='fs'
    ? {mkdirSync(){},writeFileSync:(path,value)=>files.set(path,value)}
    : name==='path'||name==='node:path' ? {join:(...parts)=>parts.join('/')}
    : name==='node:url' ? {pathToFileURL:p=>({href:['council-trusted-gate.mjs','council-check-attempts.mjs'].includes(p.split('/').at(-1))?new URL('../src/'+p.split('/').at(-1),import.meta.url).href:'file:///unavailable-test-module.mjs'})}
    : (()=>{throw Error('Unexpected require: '+name)})();
  const core={exportVariable:(name,value)=>exports.set(name,value),
    warning:(msg)=>warnings.push(msg),info(){}};
  const run=new AsyncFunction('require','process','context','github','core',source);
  await run(requireMock,{env:{RUNNER_TEMP:'/tmp',GITHUB_WORKSPACE:'/tmp'}},context,github,core);
  return {files,exports,pullsRead,warnings};
}

test('owner PR slash comment reads live exact HEAD and attaches consistent CI and file evidence',async()=>{
  const out=await extract();
  assert.equal(out.exports.get('IS_PR'),'true');
  assert.equal(out.exports.get('TARGET_SOURCE_SHA'),HEAD);
  const ci=JSON.parse(out.files.get('/tmp/ultron-council/exact-head-ci.json'));
  const files=JSON.parse(out.files.get('/tmp/ultron-council/exact-head-pr-files.json'));
  assert.equal(ci.pr.head.sha,HEAD);
  assert.equal(ci.pr.base.sha,BASE);
  assert.equal(ci.checkRuns.total_count,4);
  assert.equal(files.sourceSha,HEAD);
  assert.equal(files.baseSha,BASE);
  assert.equal(files.complete,true);
  assert.match(out.files.get('/tmp/ultron-council/body.txt'),/Exact-head base consistency/);
  assert.doesNotMatch(out.files.get('/tmp/ultron-council/body.txt'),/\/council/);
  assert.ok(out.pullsRead>=3);
  assert.equal(out.warnings.some(x=>/CI evidence remains unverified|patch evidence unverified/.test(x)),false);
});

test('owner comment preserves file evidence when CI attempt provenance is invalid',async()=>{
  const out=await extract({wrongAttempt:true});
  const ci=JSON.parse(out.files.get('/tmp/ultron-council/exact-head-ci.json'));
  const files=JSON.parse(out.files.get('/tmp/ultron-council/exact-head-pr-files.json'));
  assert.equal(ci.checkRuns,null);
  assert.equal(files.sourceSha,HEAD);
  assert.equal(files.baseSha,BASE);
});

test('owner comment scope blocks spoofed actor, non-command, closed/fork or non-main PR',async()=>{
  for(const inputs of [
    {actor:'untrusted-user'},{comment:'not a council request'},
    {state:'closed'},{fork:true},{base:'other'}, {sha:'invalid'}
  ]) {
    await assert.rejects(()=>extract(inputs),/council-pr-comment-/);
  }
});
