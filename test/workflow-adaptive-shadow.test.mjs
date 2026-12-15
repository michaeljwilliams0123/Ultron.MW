import test from 'node:test';
import assert from 'node:assert/strict';
import {planWorkflowModules} from '../src/workflow-lane-rules.mjs';

const baseSha='a'.repeat(40),headSha='b'.repeat(40);
const plan=(paths,extra={})=>planWorkflowModules({
  baseSha,headSha,inventoryComplete:true,
  changes:paths.map(path=>({path,status:'modified'})),...extra
});
test('shadow plans A, A+B, A+C and A+B+C without changing required checks',()=>{
  assert.deepEqual(plan(['README.md']).modules,['A']);
  assert.deepEqual(plan(['src/observability.mjs']).modules,['A','B']);
  assert.deepEqual(plan(['docs/RSI-SYMBOLIC-EXECUTION-RESEARCH-2026-12-14.md']).modules,['A','C']);
  assert.deepEqual(plan(['.github/workflows/verify.yml']).modules,['A','C']);
  assert.deepEqual(plan(['src/autonomous-repair-loop.mjs']).modules,['A','B','C']);
  assert.deepEqual(plan(['README.md','src/observability.mjs','.github/workflows/verify.yml']).modules,['A','B','C']);
  assert.equal(plan(['README.md']).mode,'shadow');
  assert.equal(plan(['README.md']).authorizesExecution,false);
});
test('incomplete, malformed, unclassified and deletion inventories never propose reduction',()=>{
  for(const input of [
    {inventoryComplete:false},
    {baseSha:'bad'},
    {headSha:baseSha},
    {changes:[]},
    {changes:[{path:'../README.md',status:'modified'}]},
    {changes:[{path:'README.md',status:'deleted'}]},
    {changes:[{path:'README.md',status:'renamed',previousPath:'src/owner-grants.mjs'}]},
    {changes:[{path:'README.md',status:'modified'},{path:'README.md',status:'added'}]},
    {changes:[{path:'unexpected/file',status:'modified'}]},
    {requestedModules:['D']},
  ]){
    const result=plan(['README.md'],input);
    assert.deepEqual(result.modules,['A','B','C']);
    assert.equal(result.eligibleForReduction,false);
  }
});
test('manual selection is additive and canonical, not a bypass',()=>{
  assert.deepEqual(plan(['src/autonomous-repair-loop.mjs'],{requestedModules:['A']}).modules,['A','B','C']);
  assert.deepEqual(plan(['README.md'],{requestedModules:['C','B','C']}).modules,['A','B','C']);
});
test('exact SHA, file inventory and requested modules bind a deterministic immutable digest',()=>{
  const first=plan(['README.md','src/observability.mjs'],{requestedModules:['C','B']});
  const reordered=plan(['src/observability.mjs','README.md'],{requestedModules:['B','C','B']});
  assert.equal(first.planDigest,reordered.planDigest);
  assert.match(first.planDigest,/^[a-f0-9]{64}$/);
  assert.notEqual(first.planDigest,plan(['README.md','src/observability.mjs'],{headSha:'c'.repeat(40),requestedModules:['B','C']}).planDigest);
  assert.notEqual(first.planDigest,plan(['README.md','src/observability.mjs'],{requestedModules:['B']}).planDigest);
  assert.ok(Object.isFrozen(first));
  assert.ok(Object.isFrozen(first.modules));
});

test('existing shadow CLI emits a non-authorizing plan for an offline inventory',async()=>{
  const {mkdtempSync,writeFileSync,rmSync}=await import('node:fs');
  const {tmpdir}=await import('node:os');
  const {join}=await import('node:path');
  const {fileURLToPath}=await import('node:url');
  const {execFileSync}=await import('node:child_process');
  const dir=mkdtempSync(join(tmpdir(),'ultron-module-shadow-'));
  try{
    const file=join(dir,'inventory.json');
    writeFileSync(file,JSON.stringify({baseSha,headSha,inventoryComplete:true,
      changes:[{path:'README.md',status:'modified'}]}));
    const script=fileURLToPath(new URL('../scripts/workflow-shadow.mjs',import.meta.url));
    const output=JSON.parse(execFileSync(process.execPath,[script,'--module-plan-json',file],{encoding:'utf8'}));
    assert.deepEqual(output.modules,['A']);
    assert.equal(output.authorizesExecution,false);
    writeFileSync(file,'{"inventoryComplete":false}');
    const held=JSON.parse(execFileSync(process.execPath,[script,'--module-plan-json',file],{encoding:'utf8'}));
    assert.deepEqual(held.modules,['A','B','C']);
    assert.equal(held.eligibleForReduction,false);
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test('rejects sparse and oversized manual module selections rather than silently reducing',()=>{
  const sparse=Array(2); sparse[1]='A';
  for(const requestedModules of [sparse,Array(65).fill('A')]){
    const result=plan(['README.md'],{requestedModules});
    assert.deepEqual(result.modules,['A','B','C']);
    assert.equal(result.eligibleForReduction,false);
    assert.equal(result.planDigest,null);
  }
});


test('inherited or unclassified inventory metadata never qualifies for reduction',()=>{
  const base={baseSha,headSha,inventoryComplete:true,changes:[{path:'README.md',status:'modified'}]};
  for(const candidate of [Object.create(base),{...base,changes:[Object.create(base.changes[0])]},{...base,changes:[{...base.changes[0],mode:'120000'}]},{...base,unverified:true}]){
    const result=planWorkflowModules(candidate);
    assert.deepEqual(result.modules,['A','B','C']);
    assert.equal(result.eligibleForReduction,false);
    assert.equal(result.planDigest,null);
  }
});
