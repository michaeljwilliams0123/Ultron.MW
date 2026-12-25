import test from 'node:test';
import assert from 'node:assert/strict';
import {routineStandingEligible} from '../src/council-adaptive-governance.mjs';
import {assessAsMember} from '../src/council-members.mjs';

const HEAD='a'.repeat(40),BASE='b'.repeat(40),PR=613;
function fixture(){
 const files=[{filename:'src/format-number.mjs',status:'modified'},{filename:'test/format-number.test.mjs',status:'added'}];
 return {policy:{schema:'ultron.council-adaptive-policy.v3',policyVersion:3,mode:'active',maxPaidSpendUsd:0},
  sourceSha:HEAD,prNumber:PR,flags:{security:false,autonomy:false},
  reviewEvidence:{schema:'ultron.council-exact-head-evidence.v1',verified:true,sourceSha:HEAD,baseSha:BASE,prNumber:PR,repositoryId:1424939667,providerAppId:15368,baseUpToDate:true,checks:['test','fixed-comparison','reef-runtime-probe','attested-receipt']},
  fileEvidence:{sourceSha:HEAD,baseSha:BASE,prNumber:PR,complete:true,files:files.map(f=>({...f,patch:'fixture'}))},
  filesData:{complete:true,files}};
}
function companion(f){
 return assessAsMember('Companion',{title:'fix number formatting',body:'Test regression',isPr:true,itemNumber:PR,sourceSha:HEAD,
  flags:f.flags,ownerMode:false,standingRoutine:routineStandingEligible(f),reviewEvidence:f.reviewEvidence,
  governorPosition:{conclusion:'proceed',confidence:.9,unknowns:[]}}).verdict;
}
test('verified routine agent PR can receive Companion approval without owner identity',()=>{
 const f=fixture();
 assert.equal(routineStandingEligible(f),true);
 assert.equal(companion(f),'proceed');
});
test('critical paths, renames, missing checks, stale base, inactive policy and autonomy expansion never get routine authorization',()=>{
 for(const mutate of [
  f=>{f.policy.mode='shadow';},f=>{f.policy.maxPaidSpendUsd=1;},f=>{f.flags.security=true;},f=>{f.flags.autonomy=true;},
  f=>{f.reviewEvidence.verified=false;},f=>{f.reviewEvidence.baseSha='c'.repeat(40);},
  f=>{f.reviewEvidence.checks.pop();},f=>{f.filesData.complete=false;},f=>{f.fileEvidence.complete=false;},
  f=>{f.filesData.files[0].filename='src/council-trusted-gate.mjs';},
  f=>{f.filesData.files[0].previous_filename='config/council-adaptive-policy.json';},
  f=>{f.fileEvidence.files.pop();}
 ]){
  const f=fixture();mutate(f);
  assert.equal(routineStandingEligible(f),false);
  assert.equal(companion(f),'hold');
 }
});
test('governor hold and non-PR planning cannot be converted into a standing routine vote',()=>{
 const f=fixture();
 for(const mutate of [x=>{x.governorPosition.conclusion='hold';},x=>{x.isPr=false;}]){
  const x={title:'fix number formatting',body:'Test regression',isPr:true,itemNumber:PR,sourceSha:HEAD,flags:f.flags,ownerMode:false,standingRoutine:true,reviewEvidence:f.reviewEvidence,governorPosition:{conclusion:'proceed',confidence:.9,unknowns:[]}};
  mutate(x);
  assert.equal(assessAsMember('Companion',x).verdict,'hold');
 }
});
