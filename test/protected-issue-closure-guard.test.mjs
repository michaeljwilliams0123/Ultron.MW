import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {findProtectedIssueClosures, inspectPullRequestClosureClaims} from '../scripts/check-protected-issue-closures.mjs';

test('detects GitHub issue closing keywords even when negated in prose',()=>{
 for(const body of [
  'Fixes #65',
  'This does not close #65 — consent is missing',
  'resolves #66',
  'CLOSED michaeljwilliams0123/Ultron.MW#67',
  'fix: #68',
  'Close #65, #66'
 ]){
  assert.ok(findProtectedIssueClosures(body).length>0, body);
 }
});

test('accepts cross-references and explicit non-closing descriptions',()=>{
 for(const body of [
  'Refs #65 and #66; tests pending.',
  'No acceptance for #65.',
  'Remaining work in #68.',
  'Fixes #650',
  'Fixes #19',
  'Fixes unrelated/repository#65'
 ])assert.deepEqual(findProtectedIssueClosures(body),[],body);
});

test('inspects PR title, body and new commit messages',()=>{
 const result=inspectPullRequestClosureClaims({
  title:'Docs: update #65',
  body:'Refs #65, does not resolve #67',
  commitMessages:['feat: add checks','Fixes #66']
 });
 assert.deepEqual(result.map(x=>x.issue),[67,66]);
 assert.deepEqual(result.map(x=>x.source),['pr-body','commit-message']);
});

test('identifies implicit additional IDs in a closing-keyword list',()=>{
 assert.deepEqual(findProtectedIssueClosures('Close #65, #66 and #67').map(x=>x.issue),[65,66,67]);
});

test('trusted PR edits recheck metadata without fetching PR code or rerunning Verify',()=>{
 const workflow=readFileSync(new URL('../.github/workflows/council-required-status.yml',import.meta.url),'utf8');
 assert.match(workflow,/pull_request_target:[\s\S]*?types:\s*\[[^\]]*\bedited\b[^\]]*\]/);
 assert.match(workflow,/ref: main[\s\S]*?if: github\.event_name == 'pull_request_target' && github\.event\.action == 'edited'\s+run: node scripts\/check-protected-issue-closures\.mjs/);
 const guard=fileURLToPath(new URL('../scripts/check-protected-issue-closures.mjs',import.meta.url));
 const dir=mkdtempSync(join(tmpdir(),'ultron-closure-'));
 try{
  const eventPath=join(dir,'event.json');
  function run(body,eventName='pull_request_target'){
   writeFileSync(eventPath,JSON.stringify({action:'edited',pull_request:{title:'test',body}}));
   return spawnSync(process.execPath,[guard],{cwd:dir,encoding:'utf8',
    env:{GITHUB_EVENT_NAME:eventName,GITHUB_EVENT_PATH:eventPath}});
  }
  assert.equal(run('Refs #65').status,0);
  assert.match(run('Fixes #65').stderr,/Forbidden GitHub auto-close: #65 via pr-body/);
  assert.match(run('Refs #65','pull_request').stderr,/Exact base and head SHA required/);
 }finally{rmSync(dir,{recursive:true,force:true});}
});
