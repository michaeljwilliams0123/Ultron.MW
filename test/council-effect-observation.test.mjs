import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,readdir,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {buildEffectObservation,verifyEffectObservation} from '../src/council-effect-observation.mjs';
const repository='michaeljwilliams0123/Ultron.MW', repositoryId=1424939667;
const sha='a'.repeat(40), executionKey='b'.repeat(64);
const attempt={id:'d'.repeat(64),startedAt:'2026-12-03T01:00:00.000Z',expiresAt:'2026-12-03T01:02:00.000Z'};
const read=(n)=>({attemptId:attempt.id,readId:String(n).repeat(64),
 observedAt:'2026-12-03T01:00:0'+n+'.000Z'});
const base={repository,repositoryId,executionKey,objectiveId:'routine-proof-567',sourceSha:sha,attempt};
const branch='ultron/council-builder-receipt-pilot';
const builder={...base,role:'Builder',operation:'branch.create',branch,expectedSha:sha};
const steward={...base,role:'Steward',operation:'issue.label',issueNumber:567,labels:['ready','triage']};
const branchEndpoint='/repos/'+repository+'/git/ref/heads/'+branch;
const labelEndpoint='/repos/'+repository+'/issues/567/labels';
const snapshot=(endpoint,status,body,n=1)=>({repository,repositoryId,endpoint,status,body,complete:true,...read(n)});
const branchReadback={before:snapshot(branchEndpoint,404,null),after:snapshot(branchEndpoint,200,{
 ref:'refs/heads/'+branch,object:{type:'commit',sha}
},2)};
const labelReadback={before:snapshot(labelEndpoint,200,[{name:'ready'},{name:'keep'}]),
 after:snapshot(labelEndpoint,200,[{name:'triage'},{name:'keep'},{name:'ready'}],2)};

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
   after:snapshot(labelEndpoint,200,after.map(name=>({name})),2)};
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


test('sandbox storage accepts only ordered Builder and Steward evidence within the same attempt',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'ultron-attempt-effects-'));
 t.after(()=>rm(dir,{recursive:true,force:true}));
 async function persist(intent,reads,key){
  const result=buildEffectObservation(intent,reads);
  if(result.ok)await writeFile(join(dir,key+'.json'),JSON.stringify(result.observation),{flag:'wx'});
  return result.ok;
 }
 for(const [intent,input,key] of [[builder,branchReadback,'builder'],[steward,labelReadback,'steward']]){
  assert.equal(await persist(intent,input,key),true);
  const record=JSON.parse(await readFile(join(dir,key+'.json'),'utf8'));
  assert.equal(record.attemptId,attempt.id);
  assert.equal(record.appReceipt,false);
  assert.ok(verifyEffectObservation(record,intent,input));
  const invalid=[
   {...input.after,attemptId:'e'.repeat(64)},
   {...input.after,readId:input.before.readId},
   {...input.after,observedAt:input.before.observedAt},
   {...input.after,observedAt:attempt.expiresAt},
   {...input.after,observedAt:'2026-12-03T00:59:59.999Z'}
  ];
  for(let i=0;i<invalid.length;i++)
   assert.equal(await persist(intent,{...input,after:invalid[i]},key+'-deny-'+i),false);
 }
 assert.deepEqual((await readdir(dir)).sort(),['builder.json','steward.json']);
});

test('malformed readback envelopes are structured denials, never exceptions',()=>{
 const {observation}=buildEffectObservation(builder,branchReadback);
 for(const readback of [null,false,0,'',[],{}, {before:null,after:branchReadback.after}]){
  const result=buildEffectObservation(builder,readback);
  assert.equal(result.ok,false);
  assert.equal(typeof result.reason,'string');
  assert.equal(verifyEffectObservation(observation,builder,readback),false);
 }
});
