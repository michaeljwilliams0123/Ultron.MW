import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {canonicalJson} from '../src/verification/canonical_json.mjs';
import {admitC06Replay,hasNovelC06Outputs,C06_REPLAY_OUTPUT_PATHS} from '../src/c06-replay-admission.mjs';
import {readSchedulerAudit} from '../cloud/hatchable/lib/scheduler-audit.js';
import {admitRepairTask,assertRepairStep} from '../src/repair-admission.mjs';
import {requiredTokenPermissions} from '../src/github-principal-policy.mjs';

// Four independent Cartesian products, 8^4 = 4,096 vectors each (16,384 total).
// Purely offline and deterministic: no network, random seeds, DBs, or paid APIs.
const at=Date.parse('2026-12-09T12:00:00.000Z');
const H=3600000, repo='michaeljwilliams0123/Ultron.MW';
const sha1=x=>createHash('sha1').update(String(x)).digest('hex');
const sha256=x=>createHash('sha256').update(String(x)).digest('hex');
function matrix(axes,visit){
 let n=0;
 const walk=(prefix,i)=>{
  if(i===axes.length){visit(prefix,n++);return;}
  for(const v of axes[i])walk([...prefix,v],i+1);
 };
 walk([],0);
 assert.equal(n,4096);
}

test('4096 canonicalJson key-order, nesting, toJSON and SHA-256 invariance vectors',()=>{
 const depths=[0,1,2,3,4,5,6,7];
 const perms=[
  ['z','a','m','b'],['a','b','m','z'],['m','z','b','a'],['b','m','a','z'],
  ['z','m','a','b'],['a','z','b','m'],['b','a','z','m'],['m','b','z','a']
 ];
 const shapes=['primitives','nested-obj','nested-arr','toJSON','nulls','booleans','empty','mixed'];
 const seeds=[0,1,2,3,4,5,6,7];
 const wrap=(val,d)=>d===0?val:{inner:wrap(val,d-1),tag:'d'+d};
 const make=(keys,shape,seed,depth)=>{
  const base={
   z:shape==='nulls'?null:shape==='booleans'?seed%2===0:shape==='empty'?{}:'v-'+seed,
   a:shape==='nested-arr'?[seed,seed+1,{k:seed}]:shape==='empty'?[]:seed*17,
   m:shape==='toJSON'?{ignored:99,toJSON:()=>({y:seed,x:'ok'})}:shape==='mixed'?[null,true,'s'+seed]:'m-'+seed,
   b:shape==='nested-obj'?wrap({leaf:seed},depth):wrap(seed,depth)
  };
  return Object.fromEntries(keys.map(k=>[k,base[k]]));
 };
 const perSeed=new Set();
 matrix([depths,perms,shapes,seeds],([depth,keys,shape,seed])=>{
  const a=make(keys,shape,seed,depth);
  const b=make(['a','b','m','z'],shape,seed,depth);
  const ca=canonicalJson(a), cb=canonicalJson(b);
  assert.equal(ca,cb);
  assert.equal(sha256(ca),sha256(cb));
  assert.deepEqual(JSON.parse(ca),JSON.parse(cb));
  if(shape==='toJSON')assert.ok(!ca.includes('ignored')&&ca.includes('"x":"ok"'));
  perSeed.add(depth+':'+shape+':'+seed+':'+ca);
 });
 assert.equal(perSeed.size,512);
});

test('4096 C06 replay admission and novelty vectors: fail-closed boundaries',()=>{
 const repos=[repo,'other/repo','michaeljwilliams0123/ultron.mw','',null,repo,repo,repo];
 const actors=['michaeljwilliams0123','other','michaeljwilliams0123','michaeljwilliams0123','michaeljwilliams0123','michaeljwilliams0123','michaeljwilliams0123','michaeljwilliams0123'];
 const flagCases=[
  [true,0,true,false],[false,0,true,false],[true,1,true,false],[true,0,false,false],
  [true,0,true,true],[true,-1,true,false],[true,null,true,false],[true,0,'true',false]
 ];
 const toolchains=[[],['package.json'],['src/c06-model-origin.mjs'],null,{},['.github/workflows/lane-lab-evidence.yml'],[1],undefined];
 const outputModes=['novel-one','novel-all','noop-exact','missing-key','extra-key','non-string','array-gen','null-exist'];
 matrix([[0,1,2,3,4,5,6,7],flagCases,toolchains,outputModes],([rIdx,flags,tc,mode],i)=>{
  const [pub,cents,anc,published]=flags;
  const input={
   repository:repos[rIdx],actor:actors[rIdx],publicRepository:pub,paidBudgetCents:cents,
   sourceSha:sha1('src:'+i),mainSha:sha1('main:'+i),runId:String(1000+i),
   isOriginalAncestor:anc,alreadyPublished:published,changedModelToolchainPaths:tc
  };
  const ok=repos[rIdx]===repo&&actors[rIdx]==='michaeljwilliams0123'&&pub===true&&cents===0&&anc===true&&published===false&&Array.isArray(tc)&&tc.length===0;
  if(ok){
   const res=admitC06Replay(input);
   assert.equal(res.paidBudgetCents,0);
   assert.equal(res.modelExecutionPermitted,false);
   assert.equal(res.productionAccepted,false);
   assert.ok(Object.isFrozen(res));
  }else{
   assert.throws(()=>admitC06Replay(input),/c06-replay-admission-denied/);
  }
  const base=Object.fromEntries(C06_REPLAY_OUTPUT_PATHS.map(p=>[p,'// same '+i]));
  const gen=mode==='novel-one'?{...base,[C06_REPLAY_OUTPUT_PATHS[0]]:'// changed '+i}
   :mode==='novel-all'?Object.fromEntries(C06_REPLAY_OUTPUT_PATHS.map(p=>[p,'// new '+i]))
   :mode==='noop-exact'?{...base}
   :mode==='missing-key'?{[C06_REPLAY_OUTPUT_PATHS[0]]:'a'}
   :mode==='extra-key'?{...base,'extra.js':'x'}
   :mode==='non-string'?{...base,[C06_REPLAY_OUTPUT_PATHS[0]]:123}
   :mode==='array-gen'?[]:{...base};
  const exist=mode==='null-exist'?null:{...base};
  if(['novel-one','novel-all','noop-exact'].includes(mode)){
   assert.equal(hasNovelC06Outputs(exist,gen),mode!=='noop-exact');
  }else{
   assert.throws(()=>hasNovelC06Outputs(exist,gen),/c06-replay-admission-denied/);
  }
 });
});

test('4096 scheduler audit instant validation, aggregate bounds and consistency vectors',async()=>{
 const windows=[24,168,0,1,12,48,720,NaN];
 const asOfs=[null,'2026-12-09T12:00:00Z','2026-12-09T12:00:00.000Z','2026-02-29T00:00:00Z','2026-04-31T00:00:00Z','2026-12-09T24:00:00Z','2026-12-09',123];
 const slotCases=[
  [24,0,20,4],[20,4,18,2],[168,0,160,8],[24,1,20,4],
  [20,4,18,3],[-1,25,0,0],[24,0,20.5,0],[24,0,20,-1]
 ];
 const candCases=[
  [0,0,10,5],[2,1,10,10],[0,0,0,0],[1,0,10,11],
  [0,0,25,5],[25,0,0,0],[0,25,0,0],[-1,0,0,0]
 ];
 const validAsOfs=new Set([null,'2026-12-09T12:00:00Z','2026-12-09T12:00:00.000Z']);
 let idx=0;
 for(const w of windows){
  for(const asOf of asOfs){
   for(const [rec,miss,comp,pend] of slotCases){
    for(const [hist,breach,c900,c60] of candCases){
     idx++;
     let queries=0;
     const db={query:async()=>{
      queries++;
      return {rows:[{
       window_end_slot:'2026-12-09T11:00Z',expected_slots:w,
       recorded_slots:rec,missing_slots:miss,completed_slots:comp,pending_slots:pend,
       historical_reconciled:hist,pickup_slo_breaches:breach,
       on_time_first_attempt_candidates:c900,on_time_60s_first_attempt_candidates:c60
      }]};
     }};
     const inputOk=(w===24||w===168)&&validAsOfs.has(asOf);
     const ints=[w,rec,miss,comp,pend,hist,breach,c900,c60].every(v=>Number.isSafeInteger(v)&&v>=0);
     const consistent=ints&&rec+miss===w&&comp+pend<=rec&&hist<=rec&&breach<=rec&&c900<=comp&&c60<=c900;
     if(!inputOk){
      await assert.rejects(()=>readSchedulerAudit({db,windowHours:w,asOf}),/invalid-scheduler-audit-input/);
      assert.equal(queries,0);
     }else if(!ints){
      await assert.rejects(()=>readSchedulerAudit({db,windowHours:w,asOf}),/invalid-scheduler-aggregate/);
     }else if(!consistent){
      await assert.rejects(()=>readSchedulerAudit({db,windowHours:w,asOf}),/scheduler-audit-inconsistent/);
     }else{
      const audit=await readSchedulerAudit({db,windowHours:w,asOf});
      assert.equal(audit.expectedSlots,w);
      assert.equal(audit.onTime60sFirstAttemptCandidates,c60);
      assert.ok(Object.isFrozen(audit));
     }
    }
   }
  }
 }
 assert.equal(idx,4096);
});

test('4096 GitHub repair admission, WeakSet forging and step-scope vectors',()=>{
 const ops=['branch.create','branch.update','pr.create','pr.update','pr.comment','merge','delete','unknown'];
 const ctrlModes=['ok','paused','revoked','null','ok','ok','ok','ok'];
 const pathCases=['src/ok.mjs','test/ok.test.mjs','src/other.mjs','.github/workflows/verify.yml','src/../bad.mjs','README.md',undefined,'docs/a.md'];
 const expiryOffsets=[60000,3600000,0,-1,24*H+1,NaN,60000,60000];
 const stepModes=['exact','cloned-admission','expired-step','wrong-attempt','wrong-branch','wrong-repo','wrong-actor-ref','wrong-key'];
 matrix([ops,ctrlModes,pathCases,stepModes],([op,ctrlMode,stepPath,stepMode],i)=>{
  const expOff=expiryOffsets[i%expiryOffsets.length];
  const controls=ctrlMode==='null'?null:{paused:ctrlMode==='paused',revoked:ctrlMode==='revoked'};
  const plan={
   schema:'ultron.repair.plan.v1',owner:'michaeljwilliams0123',repository:repo,
   baseSha:sha1('base:'+i),branch:'ultron/repair-matrix-'+i.toString(36),
   objective:'Deterministic bottom-layer repair admission vector '+i,
   allowedPaths:['src/ok.mjs','test/ok.test.mjs'],idempotencyKey:'repair:matrix-'+i.toString(36).padStart(6,'0'),
   maxAttempts:2,maxCostCents:0,paidFallback:false,
   expiresAt:Number.isFinite(expOff)?new Date(at+expOff).toISOString():'invalid'
  };
  const mkId=(operation,actorRef='github-app:ultron-fixture')=>({
   source:'github-installation-token-readback',verified:true,principal:'ultron-github-app',
   repository:repo,repositoryId:1424939667,installationId:7,actorRef,
   expiresAt:new Date(at+600000).toISOString(),operation,permissions:requiredTokenPermissions(operation)
  });
  const planOk=ctrlMode==='ok'&&Number.isFinite(expOff)&&expOff>0&&expOff<=24*H;
  if(!planOk){
   assert.throws(()=>admitRepairTask({plan,identityEvidence:mkId('identity.read'),controls,now:new Date(at).toISOString()}));
   return;
  }
  const admission=admitRepairTask({plan,identityEvidence:mkId('identity.read'),controls,now:new Date(at).toISOString()});
  const step={
   operation:op,repository:stepMode==='wrong-repo'?'other/repo':repo,
   branch:stepMode==='wrong-branch'?'main':plan.branch,baseSha:plan.baseSha,
   idempotencyKey:stepMode==='wrong-key'?'repair:wrong-000000':plan.idempotencyKey,
   attempt:stepMode==='wrong-attempt'?3:1,
   ...(stepPath!==undefined?{path:stepPath}:{})
  };
  const validOp=['branch.create','branch.update','pr.create','pr.update','pr.comment'].includes(op);
  const pathOk=op==='branch.update'?(stepPath==='src/ok.mjs'||stepPath==='test/ok.test.mjs'):stepPath===undefined;
  const stepOk=validOp&&pathOk&&stepMode==='exact';
  const targetAdmission=stepMode==='cloned-admission'?{...admission}:admission;
  const stepNow=stepMode==='expired-step'?admission.expiresAt:new Date(at+1000).toISOString();
  const stepId=validOp?mkId('repair.'+op,stepMode==='wrong-actor-ref'?'github-app:other':'github-app:ultron-fixture'):mkId('identity.read');
  if(stepOk){
   const out=assertRepairStep(targetAdmission,step,{now:stepNow,controls,identityEvidence:stepId});
   assert.equal(out.admitted,true);
   assert.equal(out.tokenProfile,'repair.'+op);
  }else{
   assert.throws(()=>assertRepairStep(targetAdmission,step,{now:stepNow,controls,identityEvidence:stepId}),/Repair step denied/);
  }
 });
});
