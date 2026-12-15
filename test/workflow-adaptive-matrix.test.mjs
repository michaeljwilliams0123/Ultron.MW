import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {planWorkflowModules} from '../src/workflow-lane-rules.mjs';

// Independent fixture oracle: explicit expected modules, not the planner's
// regexes. Exhaust all 1-, 2-, 3-path combinations, both allowed statuses,
// and all 8 manual module subsets. No provider calls or new workflows.
const cases=[
  ['README.md','A'],['docs/CHANGELOG.md','A'],
  ['src/observability.mjs','AB'],['test/observability.test.mjs','AB'],
  ['docs/RSI-SYMBOLIC-EXECUTION-RESEARCH-2026-12-14.md','AC'],
  ['docs/ARCHITECTURE.md','AC'],
  ['.github/workflows/verify.yml','AC'],['.github/workflows/council-required-status.yml','AC'],
  ['src/autonomous-repair-loop.mjs','ABC'],['src/council-members.mjs','ABC'],
  ['cloud/hatchable/lib/council-oidc.js','ABC'],['cloudflare/edge-shield/src/index.ts','ABC'],
  ['scripts/workflow-shadow.mjs','ABC'],['test/workflow-adaptive-shadow.test.mjs','ABC'],
  ['package-lock.json',null],['.github/dependabot.yml',null]
];
const letters=['A','B','C'];
const baseSha='a'.repeat(40),headSha='b'.repeat(40);
const input={baseSha,headSha,inventoryComplete:true};
function* combinations(start,count,prefix=[]){
  if(count===0){yield prefix;return;}
  for(let i=start;i<=cases.length-count;i++)
    yield* combinations(i+1,count-1,[...prefix,cases[i]]);
}
function subset(mask){return letters.filter((_,i)=>mask&(1<<i));}
for(const size of [1,2,3]){
  test('exhaustive '+size+'-path status and manual-request combinations',t=>{
    let count=0;
    for(const group of combinations(0,size)){
      for(let state=0;state<(1<<size);state++){
        const changes=group.map(([path],i)=>({path,status:state&(1<<i)?'added':'modified'}));
        for(let request=0;request<8;request++){
          const requestedModules=subset(request);
          const result=planWorkflowModules({...input,changes,requestedModules});
          const known=group.every(([,oracle])=>oracle!==null);
          const required=new Set(['A',...requestedModules,...group.flatMap(([,o])=>[...(o??'ABC')])]);
          const expected=letters.filter(x=>required.has(x));
          assert.deepEqual(result.modules,expected,JSON.stringify({changes,requestedModules}));
          assert.equal(result.eligibleForReduction,known&&expected.length<3);
          assert.equal(result.authorizesExecution,false);
          assert.equal(result.mode,'shadow');
          if(known){
            const contract={schema:'ultron.workflow-module-shadow.v1',baseSha,headSha,
              inventoryComplete:true,changes:[...changes].sort((a,b)=>a.path<b.path?-1:1),
              requestedModules,modules:expected};
            assert.equal(result.planDigest,createHash('sha256').update(JSON.stringify(contract)).digest('hex'));
          }else assert.equal(result.planDigest,null);
          const permuted=planWorkflowModules({...input,changes:[...changes].reverse(),
            requestedModules:[...requestedModules].reverse()});
          assert.deepEqual(permuted,result);
          count++;
        }
      }
    }
    const expectedCounts={1:256,2:3840,3:35840};
    assert.equal(count,expectedCounts[size]);
    t.diagnostic('Distinct exhaustive scenarios: '+count+' (each includes independent oracle and permutation check)');
  });
}
test('untrusted and incomplete inventories are held across boundary combinations',t=>{
  const invalidPaths=['','/README.md','../README.md','docs/../README.md','docs//x.md',
    'docs/./x.md','docs/x.md/','docs\\x.md','docs/%2e%2e/x.md','docs/x\n.md',
    'README.MD','Docs/x.md','docs/\u0000x.md','docs/'+ 'x'.repeat(1024)+'.md',
    'node_modules/foo.js','__proto__','constructor'];
  const badStatuses=['deleted','renamed','copied','changed',null,undefined,'MODIFIED'];
  let count=0;
  for(const [path] of cases){
    for(const requestedModules of Array.from({length:8},(_,i)=>subset(i))){
      const valid={path,status:'modified'};
      const bad=[
        ...invalidPaths.map(p=>[{path:p,status:'modified'}]),
        ...badStatuses.map(status=>[{path,status}]),
        [valid,valid],
        [{...valid,previousPath:'src/council-members.mjs'}],
        [{...valid,previous_filename:'src/council-members.mjs'}],
        [null],[],Array(1),
      ];
      for(const changes of bad){
        const result=planWorkflowModules({...input,changes,requestedModules});
        assert.deepEqual(result.modules,letters);
        assert.equal(result.eligibleForReduction,false);
        assert.equal(result.planDigest,null);
        assert.equal(result.authorizesExecution,false);
        count++;
      }
    }
  }
  assert.equal(count,3840);
  t.diagnostic('Distinct malformed/incomplete scenario evaluations: '+count);
});
test('exact 3000-file boundary, 64 module request boundary, and missing inventory evidence',()=>{
  const changes=Array.from({length:3000},(_,i)=>({path:'docs/check-'+i+'.md',status:'modified'}));
  const valid=planWorkflowModules({...input,changes,requestedModules:Array(64).fill('A')});
  assert.deepEqual(valid.modules,['A','C']);
  assert.match(valid.planDigest,/^[a-f0-9]{64}$/);
  for(const extra of [{changes:[...changes,{path:'docs/overflow.md',status:'added'}]},
    {inventoryComplete:false},{requestedModules:Array(65).fill('A')}]){
    const held=planWorkflowModules({...input,changes,...extra});
    assert.deepEqual(held.modules,letters);assert.equal(held.planDigest,null);
  }
});
