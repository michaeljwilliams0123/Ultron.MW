import test from 'node:test';
import assert from 'node:assert/strict';
import {buildCouncilExactHeadEvidence} from '../src/council-exact-head-evidence.mjs';

const SHA='a'.repeat(40),BASE='b'.repeat(40),APP=15368;
const REPO={id:1424939667,full_name:'michaeljwilliams0123/Ultron.MW'};
const pr=()=>({number:397,state:'open',head:{sha:SHA,repo:{...REPO}},
 base:{ref:'main',sha:BASE,repo:{...REPO}}});
const compare=()=>({status:'ahead',behind_by:0,merge_base_commit:{sha:BASE}});
const checks=()=>({total_count:4,check_runs:['test','fixed-comparison','reef-runtime-probe','attested-receipt'].map((name,i)=>({
 id:100+i,name,head_sha:SHA,status:'completed',conclusion:'success',started_at:'2026-11-26T12:00:00Z',completed_at:'2026-11-26T12:01:00Z',app:{id:APP,slug:'github-actions'}
}))});
function run(p=pr(),c=compare(),v=checks()){
 return buildCouncilExactHeadEvidence({pr:p,comparison:c,checkRuns:v});
}
test('valid GitHub Actions exact-head checks produce advisory evidence, not release authority',()=>{
 const evidence=run();
 assert.equal(evidence.verified,true);
 assert.equal(evidence.sourceSha,SHA);
 assert.equal(evidence.baseSha,BASE);
 assert.equal(evidence.prNumber,397);
 assert.equal(evidence.providerAppId,APP);
 assert.deepEqual(evidence.checks,['test','fixed-comparison','reef-runtime-probe','attested-receipt']);
 assert.equal(evidence.releaseAuthorized,false);
});
test('missing, failed, pending, stale or non-Actions check is never verified',()=>{
 for(const mutate of [
  c=>{c.check_runs.pop();},
  c=>{c.check_runs[0].conclusion='failure';},
  c=>{c.check_runs[1].status='in_progress';},
  c=>{c.check_runs[2].head_sha='c'.repeat(40);},
  c=>{c.check_runs[0].app.id=123;},
  c=>{c.check_runs[1].app.slug='untrusted-app';}
 ]){const x=checks();mutate(x);assert.equal(run(pr(),compare(),x).verified,false);}
});
test('head/base drift, fork, closed PR, or branch behind main cannot produce evidence',()=>{
 for(const mutate of [
  (p,c)=>{p.state='closed';},
  (p,c)=>{p.head.sha='invalid';},
  (p,c)=>{p.head.repo.id=12;},
  (p,c)=>{p.base.repo.full_name='foreign/repo';},
  (p,c)=>{p.base.ref='staging';},
  (p,c)=>{c.behind_by=1;},
  (p,c)=>{c.merge_base_commit.sha='c'.repeat(40);},
  (p,c)=>{c.status='diverged';}
 ]){const p=pr(),c=compare();mutate(p,c);assert.equal(run(p,c).verified,false);}
});
test('duplicate check-name impersonation is rejected',()=>{
 const v=checks();v.check_runs.push({...v.check_runs[0],app:{id:999,slug:'bogus'}});
 assert.equal(run(pr(),compare(),v).verified,false);
});
test('a missing or fabricated check array does not pass',()=>{
 assert.equal(run(pr(),compare(),{}).verified,false);
 assert.equal(run(pr(),compare(),null).verified,false);
});


test('repeated legitimate CI executions use the newest verified same-App check',()=>{
 const c=checks();
 c.check_runs.push({...c.check_runs[0],id:500,conclusion:'failure',started_at:'2026-11-26T11:00:00Z',completed_at:'2026-11-26T11:01:00Z'});c.total_count++;
 // A prior failed run must not permanently poison the same exact SHA.
 assert.equal(run(pr(),compare(),c).verified,true);
 const newest=checks();
 newest.check_runs.push({...newest.check_runs[0],id:1,conclusion:'failure',started_at:'2026-11-26T13:00:00Z',completed_at:'2026-11-26T13:01:00Z'});newest.total_count++;
 assert.equal(run(pr(),compare(),newest).verified,false);
 const pending=checks();
 pending.check_runs.push({...pending.check_runs[0],id:501,status:'in_progress',conclusion:null});pending.total_count++;
 assert.equal(run(pr(),compare(),pending).verified,false);
});
