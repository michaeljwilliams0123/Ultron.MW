import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {selectCouncilTargetNumber} from '../src/council-trusted-gate.mjs';
const SHA='a'.repeat(40),BASE='b'.repeat(40),REPO=1424939667;
const pr={number:546,head:{sha:SHA,repo:{id:REPO}},base:{sha:BASE,ref:'main',repo:{id:REPO}}};
function event(id){return {action:'completed',workflow_run:{workflow_id:id,event:'pull_request',status:'completed',conclusion:'success',head_repository:{id:REPO},head_sha:SHA,pull_requests:[pr]}}}
test('last successful prerequisite workflow can wake the trusted gate',()=>{
 for(const id of [388875616,414195978])assert.equal(selectCouncilTargetNumber('workflow_run',event(id)),546);
});
test('untrusted or ambiguous completions never wake the gate',()=>{
 for(const id of [414195978,401204437])for(const mutate of [
  e=>{e.workflow_run.head_repository.id=7},e=>{e.workflow_run.head_sha=BASE},
  e=>{e.workflow_run.pull_requests=[]},e=>{e.workflow_run.pull_requests=[pr,pr]},
  e=>{e.workflow_run.conclusion='failure'},e=>{e.workflow_run.event='push'}
 ]){const e=structuredClone(event(id));mutate(e);assert.equal(selectCouncilTargetNumber('workflow_run',e),null);}
 assert.equal(selectCouncilTargetNumber('workflow_run',event(999999)),null);
 assert.equal(selectCouncilTargetNumber('workflow_run',event(401204437)),null);
});
test('trusted workflow listens for all pinned prerequisite completions, without candidate execution',()=>{
 const y=readFileSync(new URL('../.github/workflows/council-required-status.yml',import.meta.url),'utf8');
 assert.match(y,/workflows: \["Ultron core verification", "Ultron ops audit lane"\]/);
 for(const id of [388875616,414195978])assert.ok(y.includes('workflow_run.workflow_id == '+id));
 assert.match(y,/ref: main/);
 assert.match(y,/verifiedCouncilCheckInventory\(checks\.data,pr\.head\.sha/);
});


test('advisory Council uses trusted changed-file risk, not PR prose, and reports the actual scan population',()=>{
 const y=readFileSync(new URL('../.github/workflows/council-debate.yml',import.meta.url),'utf8');
 assert.match(y,/classifyTrustedRisk\(\{files:observedFiles,filesComplete:/);
 assert.match(y,/ORIGINAL_SECURITY_SIGNAL',risk\.security\?'1':'0'/);
 assert.match(y,/scanCouncilChangedFilesInBatches\(/);
 assert.match(y,/candidateTotal:allCandidates\.length/);
});
test('trusted gate publishes only after fresh CI verification and reads all attempts',()=>{
 const y=readFileSync(new URL('../.github/workflows/council-required-status.yml',import.meta.url),'utf8');
 assert.match(y,/filter:'all'/);
 const publication=y.split('- name: Publish check run as the Council Gate App')[1];
 assert.match(publication,/COUNCIL_REVIEW_EVIDENCE_FILE/);
 assert.match(publication,/publishBoundCouncilDecision\(\{observed,/);
 assert.match(publication,/snapshot:\{pr:finalPr,checkRuns:freshChecks,ciReadStartedAt\}/);
 assert.ok(publication.indexOf('await publishBoundCouncilDecision(')<publication.indexOf('github.rest.checks.create('));
});
test('trusted gate computes and forwards base-vs-head AST unknown deltas only for zero-sink unknowns',()=>{
 const y=readFileSync(new URL('../.github/workflows/council-required-status.yml',import.meta.url),'utf8');
 assert.match(y,/e\.reports\.filter\(r=>r\.status==='unknown'&&r\.findings\.length===0\)/);
 assert.match(y,/compareCouncilUnknowns\(\{/);
 assert.match(y,/ref:pr\.base\.sha/);
 assert.match(y,/COUNCIL_UNKNOWN_DELTAS_FILE/);
 const runner=readFileSync(new URL('../scripts/enforce-council-acceptance.mjs',import.meta.url),'utf8');
 assert.match(runner,/unknownDeltas:read\(process\.env\.COUNCIL_UNKNOWN_DELTAS_FILE\)/);
 assert.match(runner,/baselineUnchangedUnknowns/);
});
