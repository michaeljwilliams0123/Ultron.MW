import test from 'node:test';
import assert from 'node:assert/strict';
import {routineCouncilAdvisory} from '../src/council-advisory-pilot.mjs';
import {buildGateCheckRun, gatePasses} from '../src/council-trusted-gate.mjs';

const sourceSha='a'.repeat(40),baseSha='b'.repeat(40),prNumber=675;
const target={sourceSha,baseSha,prNumber};
const held={...target,schema:'ultron.council-trusted-gate.v2',status:'held',
 reason:'council-not-unanimous',securitySensitive:false,overrideUsed:false,approvedCount:5};
const shadow={...target,schema:'ultron.council-adaptive-shadow.v1',policyVersion:3,mode:'shadow',
 authorizesMerge:false,paidSpendAuthorizedUsd:0,decision:'held',reason:'multiple-model-outages',riskTier:0};
const files=[{filename:'docs/guide.md',status:'modified'}];
const baseline={result:held,shadow,files,filesComplete:true};
const publisherOptions={sha:sourceSha,baseSha,prNumber};

test('eligible pilot reports advice without satisfying the trusted check',()=>{
 const disabled=routineCouncilAdvisory(baseline);
 assert.equal(disabled.eligible,true);
 assert.equal(disabled.enabled,false);
 assert.equal(buildGateCheckRun({...held,routineAdvisory:disabled},publisherOptions).conclusion,'failure');
 const pilot=routineCouncilAdvisory({...baseline,enabled:true});
 const result={...held,routineAdvisory:pilot};
 const check=buildGateCheckRun(result,publisherOptions);
 assert.equal(check.name,'ultron/council-7of7');
 assert.equal(check.conclusion,'failure');
 assert.match(check.output.title,/Council advisory/);
 assert.match(check.output.summary,/not merge or release authorization/i);
 assert.equal(gatePasses(result,sourceSha,prNumber),false);
 assert.equal(buildGateCheckRun(result,{...publisherOptions,baseSha:'c'.repeat(40)}).conclusion,'failure');
});

test('stale, incomplete, trust-root, source, missing CI and explicit dissent remain blocking',()=>{
 for(const patch of [
  {filesComplete:false},
  {files:[{filename:'docs/guide.md',status:'renamed',previous_filename:'.github/workflows/verify.yml'}]},
  {files:[{filename:'src/example.mjs',status:'modified'}]},
  {files:[{filename:'docs/guide.md',status:'modified',previous_filename:'README.md'}]},
  {shadow:{...shadow,baseSha:'c'.repeat(40)}},
  {shadow:{...shadow,reason:'exact-head-ci-incomplete'}},
  {shadow:{...shadow,reason:'material-or-unclassified-model-dissent'}},
  {shadow:{...shadow,reason:'material-or-unclassified-role-dissent'}},
  {shadow:{...shadow,riskTier:2}},
  {result:{...held,securitySensitive:true}},
 ]){
  const pilot=routineCouncilAdvisory({...baseline,...patch,enabled:true});
  assert.equal(pilot.eligible,false,JSON.stringify(patch));
  assert.equal(buildGateCheckRun({...held,routineAdvisory:pilot},publisherOptions).conclusion,'failure');
 }
});
