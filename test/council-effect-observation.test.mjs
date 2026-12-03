import test from 'node:test';
import assert from 'node:assert/strict';
import {buildEffectObservation,verifyEffectObservation} from '../src/council-effect-observation.mjs';
const repository='michaeljwilliams0123/Ultron.MW', repositoryId=1424939667;
const sha='a'.repeat(40), executionKey='b'.repeat(64);
const base={repository,repositoryId,executionKey,objectiveId:'routine-proof-567',sourceSha:sha};
const branch='ultron/council-builder-receipt-pilot';
const builder={...base,role:'Builder',operation:'branch.create',branch,expectedSha:sha};
const steward={...base,role:'Steward',operation:'issue.label',issueNumber:567,labels:['ready','triage']};
const branchEndpoint='/repos/'+repository+'/git/ref/heads/'+branch;
const labelEndpoint='/repos/'+repository+'/issues/567/labels';
const snapshot=(endpoint,status,body)=>({repository,repositoryId,endpoint,status,body,complete:true});
const branchReadback={before:snapshot(branchEndpoint,404,null),after:snapshot(branchEndpoint,200,{
 ref:'refs/heads/'+branch,object:{type:'commit',sha}
})};
const labelReadback={before:snapshot(labelEndpoint,200,[{name:'ready'},{name:'keep'}]),
 after:snapshot(labelEndpoint,200,[{name:'triage'},{name:'keep'},{name:'ready'}])};

test('Builder observes exact absent-to-present branch and SHA, not actor or permission',()=>{
 const {ok,observation}=buildEffectObservation(builder,branchReadback);
 assert.equal(ok,true);
 assert.equal(observation.observation,'exact-branch-sha-match');
 assert.equal(observation.actorAttributionVerified,false);
 assert.equal(observation.appReceipt,false);
 assert.equal(observation.authorizesExecution,false);
 assert.equal(observation.repairsHistoricalRecord,false);
 assert.equal(verifyEffectObservation(observation,builder,branchReadback),true);
 for(const readback of [
  {...branchReadback,before:branchReadback.after},
  {...branchReadback,before:{...branchReadback.before,status:403}},
  {...branchReadback,after:{...branchReadback.after,body:{ref:'refs/heads/main',object:{type:'commit',sha}}}},
  {...branchReadback,after:{...branchReadback.after,body:{ref:'refs/heads/'+branch,object:{type:'commit',sha:'c'.repeat(40)}}}}
 ]) assert.equal(buildEffectObservation(builder,readback).ok,false);
});
test('Steward observes only an exact additive label delta, never actor attribution',()=>{
 const {ok,observation}=buildEffectObservation(steward,labelReadback);
 assert.equal(ok,true);
 assert.equal(observation.observation,'additive-label-presence');
 assert.equal(observation.actorAttributionVerified,false);
 assert.equal(verifyEffectObservation(observation,steward,labelReadback),true);
 for(const [before,after] of [
  [['ready','keep'],['ready','triage']], // removal
  [['ready','keep'],['ready','keep','triage','extra']], // unrelated addition
  [['ready','triage'],['ready','triage']], // no action-specific delta
  [['ready','keep'],['ready','keep','triage','triage']], // ambiguous snapshot
  [['ready','keep'],['ready','keep']] // absent intended addition
 ]){
  const readback={before:snapshot(labelEndpoint,200,before.map(name=>({name}))),
   after:snapshot(labelEndpoint,200,after.map(name=>({name})))};
  assert.equal(buildEffectObservation(steward,readback).ok,false);
 }
});
test('wrong task, repo, resource, digest or incomplete inventory cannot reconcile',()=>{
 const {observation}=buildEffectObservation(steward,labelReadback);
 for(const patch of [{objectiveId:'wrong-task-568'},{executionKey:'c'.repeat(64)},
  {sourceSha:'c'.repeat(40)},{issueNumber:568},{repositoryId:8},{operation:'issue.assign'},
  {labels:['triage']}])
  assert.equal(verifyEffectObservation(observation,{...steward,...patch},labelReadback),false);
 assert.equal(verifyEffectObservation({...observation,intentDigest:'e'.repeat(64)},steward,labelReadback),false);
 assert.equal(verifyEffectObservation({...observation,appReceipt:true},steward,labelReadback),false);
 assert.equal(buildEffectObservation(steward,{...labelReadback,after:{...labelReadback.after,complete:false}}).ok,false);
 assert.equal(buildEffectObservation(steward,{...labelReadback,after:{...labelReadback.after,endpoint:labelEndpoint+'?page=2'}}).ok,false);
});
