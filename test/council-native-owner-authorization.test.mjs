import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {evaluateTrustedCouncilGate,gatePasses,buildGateCheckRun} from '../src/council-trusted-gate.mjs';
import {readTrustedMergedCouncilDecision} from '../src/evidence/release-proof.mjs';
const HEAD='a'.repeat(40),BASE='b'.repeat(40),PR=613,NOW='2026-11-29T16:00:00.000Z';
const OWNER={login:'michaeljwilliams0123',id:308995719,type:'User'};
const BOT={login:'michaeljwilliams0123ultron',id:354634860,type:'User'};
const repo={id:1424939667,full_name:'michaeljwilliams0123/Ultron.MW'};
const roles=['Builder','Skeptic','Steward','Predictor','Generator','Sentinel','Companion'];
function facts(){
 const pr={number:PR,state:'open',user:OWNER,head:{sha:HEAD,repo},base:{sha:BASE,ref:'main',repo}};
 const report={isPr:true,itemNumber:PR,sourceSha:HEAD,hold:true,memberAssessments:roles.map((role,i)=>({identity:{role},verdict:i===0?'hold':'proceed'}))};
 const receipt={decision:'hold',publication:{members:roles.map((role,i)=>({roleId:'ultron-'+role.toLowerCase(),conclusion:i===0?'hold':'proceed',unknowns:[],dissentTags:[],evidenceRefs:['test:fixture']}))},modelReview:{results:Object.fromEntries(['Builder','Skeptic','Sentinel'].map(role=>[role,{source:'model',modelInvoked:true,verdict:'proceed',disagreements:[]}]))}};
 const ci={pr,comparison:{behind_by:0},checkRuns:{total_count:4,check_runs:['test','fixed-comparison','reef-runtime-probe','attested-receipt'].map((name,i)=>({id:i+1,name,head_sha:HEAD,app:{id:15368},status:'completed',conclusion:'success',started_at:'2026-11-29T15:00:00Z',completed_at:'2026-11-29T15:01:00Z'}))}};
 const comment={id:77,user:OWNER,created_at:'2026-11-29T15:45:00Z',updated_at:'2026-11-29T15:45:00Z',body:'/council authorize '+PR+' '+HEAD+' '+BASE+' -- Owner reviewed the change and authorizes the protected merge.'};
 return {pr,report,receipt,files:[{filename:'config/council-adaptive-policy.json'}],filesComplete:true,overrideComment:comment,ownerPublicJwk:null,ci,now:NOW};
}
test('native owner authorization replaces custom signature without manufacturing votes',()=>{
 const r=evaluateTrustedCouncilGate(facts());
 assert.equal(r.status,'owner-authorized-native');
 assert.equal(r.approvedCount,6);
 assert.equal(r.overrideSignatureVerified,undefined);
 assert.equal(r.ownerNativeAuthorizationVerified,true);
 assert.equal(gatePasses(r,HEAD,PR),true);
 const check=buildGateCheckRun(r,{sha:HEAD,prNumber:PR});
 assert.equal(check.conclusion,'success');
 assert.equal(check.output.title,'GitHub owner authorization #77 (merge only)');
 assert.equal(gatePasses({...r,ownerNativeAuthorizationVerified:false},HEAD,PR),false);
});
test('bots, stale or edited comments, wrong head/base and incomplete evidence cannot authorize',()=>{
 for(const mutate of [
  f=>{f.overrideComment=null;},f=>{f.overrideComment.user=BOT;},
  f=>{f.overrideComment.user={...OWNER,type:'Bot'};},
  f=>{f.overrideComment.user={...OWNER,id:1};},
  f=>{f.overrideComment.body=f.overrideComment.body.replace(HEAD,'c'.repeat(40));},
  f=>{f.overrideComment.body=f.overrideComment.body.replace(BASE,'c'.repeat(40));},
  f=>{f.overrideComment.body=f.overrideComment.body.replace('/council authorize 613','/council authorize 614');},
  f=>{f.overrideComment.updated_at=NOW;},
  f=>{f.overrideComment.created_at=f.overrideComment.updated_at='2026-11-27T16:00:00Z';},
  f=>{f.overrideComment.created_at=f.overrideComment.updated_at='2026-11-29T17:00:00Z';},
  f=>{f.filesComplete=false;},f=>{f.report.memberAssessments.pop();},
  f=>{f.ci=null;},f=>{f.ci.checkRuns.check_runs[0].conclusion='failure';},
  f=>{f.ci.comparison.behind_by=1;},f=>{f.ci.pr={...f.pr,base:{...f.pr.base,sha:'c'.repeat(40)}};}
 ]){
  const f=facts();mutate(f);
  assert.equal(gatePasses(evaluateTrustedCouncilGate(f),HEAD,PR),false);
 }
});
test('native owner authorization is merge-only and cannot become strict release authority',async()=>{
 const result=evaluateTrustedCouncilGate(facts()),check={id:77,app:{id:5765239,slug:'ultron-council-gate'},...buildGateCheckRun(result,{sha:HEAD,prNumber:PR})};
 const main='d'.repeat(40);
 const sourcePr={number:PR,state:'closed',draft:false,merged_at:NOW,merge_commit_sha:main,head:{sha:HEAD,repo},base:{ref:'main',repo}};
 assert.equal(await readTrustedMergedCouncilDecision({commitSha:main,sourcePr,councilCheck:check,integrationBaseSha:BASE}),null);
});

test('published hold offers a copyable owner comment only for the reviewed target with complete CI',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'council-owner-handoff-'));
 t.after(()=>rm(dir,{recursive:true,force:true}));
 const cases=[
  ['ready',()=>{}, {},true],
  ['behind',f=>{f.ci.comparison.behind_by=1;}, {},false],
  ['missing-ci',f=>{f.ci=null;}, {},false],
  ['partial-files',f=>{f.filesComplete=false;}, {},false],
  ['missing-report',f=>{f.report=null;}, {},false],
  ['stale-base',()=>{}, {baseSha:'c'.repeat(40)},false],
  ['wrong-head',()=>{}, {sha:'c'.repeat(40)},false],
  ['routine',f=>{f.files=[{filename:'docs/example.md'}];}, {},false],
 ];
 const stem='/council authorize '+PR+' '+HEAD+' '+BASE+' --';
 for(const [name,mutate,options,expected] of cases){
  const f=facts(); f.overrideComment=null; mutate(f);
  const decision=evaluateTrustedCouncilGate(f);
  const check=buildGateCheckRun(decision,{sha:HEAD,baseSha:BASE,prNumber:PR,...options});
  const path=join(dir,name+'.json');
  await writeFile(path,JSON.stringify(check),{flag:'wx'});
  const saved=JSON.parse(await readFile(path,'utf8'));
  assert.equal(saved.conclusion,'failure',name);
  assert.equal(gatePasses(decision,HEAD,PR),false,name);
  assert.equal(saved.output.summary.includes(stem),expected,name);
 }
});
