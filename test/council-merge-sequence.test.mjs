import test from 'node:test';
import assert from 'node:assert/strict';
import {selectNextQueuedPr,planSequenceRefresh} from '../src/council-merge-sequence.mjs';
const fixture=(number,extra={})=>({number,state:"open",draft:false,user:{id:308995719},head:{ref:"fix-"+number,sha:"a".repeat(40),repo:{id:1424939667}},base:{ref:"main",repo:{id:1424939667}},auto_merge:{merge_method:"squash",enabled_by:{id:308995719}},mergeable:true,mergeable_state:"behind",...extra});
const sha='b'.repeat(40);
test('initial dependency order, then ascending PR number',()=>{assert.equal(selectNextQueuedPr([fixture(614),fixture(615),fixture(618)]).number,618);assert.equal(selectNextQueuedPr([fixture(630),fixture(629)]).number,629);});
test('only owner-opted same-repo non-draft squash candidates',()=>{for(const bad of [{draft:true},{auto_merge:null},{auto_merge:{merge_method:'squash',enabled_by:{id:1}}},{user:{id:1}},{head:{...fixture(618).head,repo:{id:1}}},{base:{...fixture(618).base,ref:'other'}},{head:{...fixture(618).head,ref:'main'}}])assert.equal(selectNextQueuedPr([fixture(618,bad)]),null);});
test('exact-head refresh only when behind; wait or hold otherwise',()=>{assert.deepEqual(planSequenceRefresh(fixture(614),sha),{state:'refresh',number:614,expectedHeadSha:'a'.repeat(40),mainSha:sha});assert.equal(planSequenceRefresh(fixture(615,{mergeable:false,mergeable_state:'dirty'}),sha).state,'conflict');for(const state of ['blocked','unknown','clean'])assert.equal(planSequenceRefresh(fixture(615,{mergeable_state:state}),sha).state,'wait');});
test('truncated inventory and invalid main SHA fail closed',()=>{assert.throws(()=>selectNextQueuedPr(Array.from({length:100},(_,i)=>fixture(i+1))),/queue-inventory-incomplete/);assert.throws(()=>planSequenceRefresh(fixture(614),'bad'),/invalid-main/);});

import {readFileSync} from 'node:fs';
test('sequence refresh runs only on explicit owner dispatch from main',()=>{
 const y=readFileSync(new URL('../.github/workflows/lane-ops-audit.yml',import.meta.url),'utf8');
 const j=y.split('\n  sequenced-pr-refresh:\n')[1];
 assert.ok(j);
 assert.doesNotMatch(j,/workflow_run|schedule|force: true|pulls\.merge\(/);
 assert.match(j,/github\.event_name == 'workflow_dispatch'/);
 assert.match(j,/inputs\.ops_task == 'sequenced-pr-refresh'/);
 assert.match(j,/github\.actor_id == '308995719'/);
 assert.match(j,/github\.triggering_actor == 'michaeljwilliams0123'/);
 assert.match(j,/github\.ref == 'refs\/heads\/main'/);
 assert.match(j,/expected_head_sha:plan.expectedHeadSha/);
 assert.match(j,/cancel-in-progress: false/);
});
