import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {classifyAdaptiveRisk,evaluateAdaptiveShadow} from '../src/council-adaptive-governance.mjs';
import {applyAdaptivePolicy,gatePasses} from '../src/council-trusted-gate.mjs';
const H='a'.repeat(40),B='b'.repeat(40),P=123;
const roles=['Builder','Skeptic','Steward','Predictor','Generator','Sentinel','Companion'];
const repo={id:1424939667,full_name:'michaeljwilliams0123/Ultron.MW'};
function facts(path='src/format-number.mjs',votes=6){
 const pr={number:P,state:'open',head:{sha:H,repo},base:{sha:B,ref:'main',repo}};
 const report={isPr:true,itemNumber:P,sourceSha:H,hold:votes<7,memberAssessments:roles.map((role,i)=>({identity:{role},verdict:i<votes?'proceed':'abstain'}))};
 const receipt={decision:votes===7?'proceed':'hold',publication:{members:roles.map((role,i)=>({roleId:'ultron-'+role.toLowerCase(),conclusion:i<votes?'proceed':'abstain',unknowns:[],dissentTags:[],evidenceRefs:['case:exact-head']}))},modelReview:{results:Object.fromEntries(['Builder','Skeptic','Sentinel'].map(role=>[role,{source:'model',modelInvoked:true,verdict:'proceed',disagreements:[],findings:[]}]))}};
 return {pr,files:[{filename:path}],filesComplete:true,report,receipt,
 ci:{pr,comparison:{status:'ahead',behind_by:0},checkRuns:{total_count:4,check_runs:['test','fixed-comparison','reef-runtime-probe','attested-receipt'].map((name,i)=>({id:i+1,name,head_sha:H,app:{id:15368},status:'completed',conclusion:'success',started_at:'2026-11-26T12:00:00Z',completed_at:'2026-11-26T12:01:00Z'}))}},
 roleVerification:{schema:'ultron.council-role-attestation-verification.v1',verified:true,rolesVerified:7,sourceSha:H,authority:'shared-council-controller'},
 taint:{schema:'ultron.council-taint-evidence.v1',sourceSha:H,prNumber:P,complete:true,candidateFiles:1,scannedFiles:1,reports:[{file:path,status:'no-known-flow',findings:[],unknownCount:0}]},
 legacy:{sourceSha:H,baseSha:B,prNumber:P,status:'held',reason:'council-not-unanimous',approvedCount:votes,holdRoles:roles.slice(votes),modelHoldRoles:[]}};
}
test('classifies only bounded routine paths; critical names and renames take precedence',()=>{
 for(const [filename,tier] of [['docs/note.md',0],['cloud/hatchable/public/style.css',1],['src/format-number.mjs',2],['cloudflare/edge-shield/src/neon-write-probe.ts',2],['cloudflare/edge-shield/test/runtime-integration.test.mjs',2],['cloudflare/agent-relay/worker.mjs',3],['cloudflare/edge-shield/src/release-authorization.ts',4],['cloudflare/edge-shield/wrangler.toml',3],['cloud/hatchable/migrations/0001_table.sql',3],['cloud/hatchable/lib/release-proof.js',4],['cloud/hatchable/public/standing-policy.js',4],['src/council-adaptive-governance.mjs',4],['.github/workflows/verify.yml',4],['unknown/path',3]]){
  assert.equal(classifyAdaptiveRisk({files:[{filename}],filesComplete:true}).tier,tier,filename);
 }
 assert.equal(classifyAdaptiveRisk({files:[{filename:'docs/note.md',previous_filename:'src/council-trusted-gate.mjs'}],filesComplete:true}).tier,4);
 assert.equal(classifyAdaptiveRisk({files:[{filename:'docs/note.md'}],filesComplete:false}).tier,4);
});
test('standard six approvals and a documented abstention are shadow-eligible, not merge permission',()=>{
 const r=evaluateAdaptiveShadow(facts());
 assert.equal(r.decision,'eligible');assert.equal(r.requiredCount,6);assert.equal(r.approvedCount,6);assert.equal(r.authorizesMerge,false);
});
test('tier-specific quorum, with no manufactured approval',()=>{
 for(const [path,votes,expected] of [['docs/note.md',4,'eligible'],['cloud/hatchable/public/style.css',5,'eligible'],['src/format-number.mjs',5,'held'],['cloud/hatchable/migrations/0001_table.sql',6,'held'],['cloud/hatchable/lib/release-proof.js',7,'held']]){
  const f=facts(path,votes);if(!path.endsWith('.mjs')&&!path.endsWith('.js'))f.taint={...f.taint,candidateFiles:0,scannedFiles:0,reports:[]};
  assert.equal(evaluateAdaptiveShadow(f).decision,expected,path);
 }
});
test('unclassified dissent, unresolved unknowns and security findings never get outvoted',()=>{
 for(const mutate of [f=>{f.report.memberAssessments[6].verdict='hold';f.receipt.publication.members[6].conclusion='hold';},f=>f.receipt.publication.members[6].unknowns.push('unresolved'),f=>f.receipt.publication.members[6].dissentTags.push('security'),f=>f.receipt.modelReview.results.Skeptic.verdict='hold',f=>f.taint.reports[0].findings.push({kind:'taint-flow'}),f=>f.taint.reports[0].unknownCount=1]){
  const f=facts();mutate(f);assert.equal(evaluateAdaptiveShadow(f).decision,'held');
 }
});
test('explicit provider outage is separate from affirmative model evidence; missing evidence fails closed',()=>{
 const f=facts();f.receipt.modelReview.results.Sentinel={source:'deterministic-fallback',modelInvoked:false,fallbackReason:'free-tier-exhausted-or-failed',verdict:'hold',disagreements:[]};
 const r=evaluateAdaptiveShadow(f);assert.equal(r.decision,'eligible');assert.deepEqual(r.unavailableModels,['Sentinel']);
 for(const mutate of [x=>delete x.receipt.modelReview.results.Sentinel,x=>x.roleVerification.verified=false,x=>x.ci.checkRuns.check_runs[0].conclusion='skipped',x=>x.ci.pr.base.sha='c'.repeat(40),x=>x.taint.complete=false,x=>x.report.memberAssessments.pop(),x=>x.receipt.publication.members[0].evidenceRefs=[]]){
  const b=facts();mutate(b);assert.equal(evaluateAdaptiveShadow(b).decision,'held');
 }
});

test('complete 7/7 exact-head evidence tolerates a total provider outage without manufacturing votes',()=>{
 const f=facts('src/format-number.mjs',7);
 for(const role of ['Builder','Skeptic','Sentinel']){
  f.receipt.modelReview.results[role]={source:'deterministic-fallback',modelInvoked:false,
   fallbackReason:'free-tier-exhausted-or-failed',verdict:'hold',disagreements:[]};
 }
 f.legacy.modelHoldRoles=['Builder','Skeptic','Sentinel'];
 const result=evaluateAdaptiveShadow(f);
 assert.equal(result.decision,'eligible');
 assert.equal(result.approvedCount,7);
 assert.deepEqual(result.nonApprovals,[]);
 assert.deepEqual(result.unavailableModels,['Builder','Skeptic','Sentinel']);
 assert.equal(result.authorizesMerge,false);

 const partial=facts('src/format-number.mjs',6);
 for(const role of ['Builder','Skeptic','Sentinel']){
  partial.receipt.modelReview.results[role]={source:'deterministic-fallback',modelInvoked:false,
   fallbackReason:'free-tier-exhausted-or-failed',verdict:'hold',disagreements:[]};
 }
 partial.legacy.modelHoldRoles=['Builder','Skeptic','Sentinel'];
 assert.equal(evaluateAdaptiveShadow(partial).decision,'held');
});

test('trusted-main policy activates the bounded adaptive decision on the exact head',()=>{
 const f=facts('src/format-number.mjs',7);
 for(const role of ['Builder','Skeptic','Sentinel']){
  f.receipt.modelReview.results[role]={source:'deterministic-fallback',modelInvoked:false,
   fallbackReason:'free-tier-exhausted-or-failed',verdict:'hold',disagreements:[]};
 }
 f.legacy={...f.legacy,securitySensitive:false,securityPaths:[],overrideUsed:false,
  modelHoldRoles:['Builder','Skeptic','Sentinel'],schema:'ultron.council-trusted-gate.v2'};
 const shadow=evaluateAdaptiveShadow(f);
 const policy=JSON.parse(readFileSync(new URL('../config/council-adaptive-policy.json',import.meta.url),'utf8'));
 const result=applyAdaptivePolicy(f.legacy,shadow,policy);
 assert.equal(policy.mode,'active');
 assert.equal(result.status,'accepted-adaptive');
 assert.equal(gatePasses(result,H,P),true);
});

test('real Skeptic advisory about missing PR test prose is non-material only with changed tests and independently verified CI',async()=>{
 const {assessAsMember}=await import('../src/council-members.mjs');
 const {buildCouncilExactHeadEvidence}=await import('../src/council-exact-head-evidence.mjs');
 const f=facts('src/format-number.mjs',7);
 f.files.push({filename:'test/format-number.test.mjs',status:'added'});
 f.taint.candidateFiles=2;f.taint.scannedFiles=2;
 f.taint.reports.push({file:'test/format-number.test.mjs',status:'no-known-flow',findings:[],unknownCount:0});
 f.ci.comparison.merge_base_commit={sha:B};
 f.ci.checkRuns.check_runs.forEach((c,i)=>{c.id=i+1;c.app.slug='github-actions';});
 const reviewEvidence=buildCouncilExactHeadEvidence(f.ci);
 assert.equal(reviewEvidence.verified,true);
 const member=assessAsMember('Skeptic',{title:'Add number formatting',body:'Implement rounding for display.',isPr:true,itemNumber:P,sourceSha:H,flags:{},ownerMode:true,reviewEvidence,governorPosition:{conclusion:'proceed',confidence:.85,unknowns:[]}});
 assert.equal(member.verdict,'hold');
 f.report.memberAssessments[1]=member;
 f.legacy.approvedCount=6;f.legacy.holdRoles=['Skeptic'];
 const result=evaluateAdaptiveShadow(f);
 assert.equal(result.decision,'eligible');
 assert.equal(result.approvedCount,6);assert.deepEqual(result.nonApprovals,['Skeptic']);
 for(const mutate of [
  x=>{x.files[1].status='removed';x.taint.candidateFiles=1;x.taint.scannedFiles=1;x.taint.reports.pop();},
  x=>{x.ci.comparison.merge_base_commit.sha='f'.repeat(40);},
  x=>{x.receipt.modelReview.results.Skeptic.verdict='hold';},
  x=>{x.report.memberAssessments[1]={...member,advisoryReason:null};},
  x=>{x.receipt.publication.members[1].unknowns=['unresolved'];}
 ]){
  const altered=structuredClone(f);mutate(altered);assert.equal(evaluateAdaptiveShadow(altered).decision,'held');
 }
});

test('total outage exception excludes two missing models and missing credentials',()=>{
 for(const [missing,reason] of [[['Builder','Skeptic'],'free-tier-exhausted-or-failed'],
  [['Builder','Skeptic','Sentinel'],'no-credentials']]){
  const f=facts('src/format-number.mjs',7);
  for(const role of missing)f.receipt.modelReview.results[role]={source:'deterministic-fallback',
   modelInvoked:false,fallbackReason:reason,verdict:'hold',disagreements:[]};
  f.legacy.modelHoldRoles=missing;
  assert.equal(evaluateAdaptiveShadow(f).decision,'held');
 }
});

test('real AST scanner callback unknowns and unconditional sinks both fail closed as material-or-unclassified-source-finding',async()=>{
 const {scanCouncilChangedFiles}=await import('../src/council-taint-evidence.mjs');
 const f=facts('src/format-number.mjs',7);
 f.taint=scanCouncilChangedFiles({
  sourceSha:H,
  prNumber:P,
  sources:[{
   filename:'src/format-number.mjs',
   source:'export const ok = [1, 2].filter(x => x > 1);\n'
  }]
 });
 assert.equal(f.taint.reports[0].status,'unknown');
 assert.ok(f.taint.reports[0].unknownCount>=1);
 assert.ok(f.taint.reports[0].unknownKinds.includes('callback-analysis-incomplete'));
 const heldUnknown=evaluateAdaptiveShadow(f);
 assert.equal(heldUnknown.decision,'held');
 assert.equal(heldUnknown.reason,'material-or-unclassified-source-finding');

 const sinkScan=scanCouncilChangedFiles({
  sourceSha:H,
  prNumber:P,
  sources:[{
   filename:'src/format-number.mjs',
   source:'export function run(cmd){ return eval(cmd); }\n'
  }]
 });
 assert.equal(sinkScan.reports[0].status,'findings');
 assert.ok(sinkScan.reports[0].findings.length>=1);
 const sinkFacts=facts('src/format-number.mjs',7);
 sinkFacts.taint=sinkScan;
 const heldSink=evaluateAdaptiveShadow(sinkFacts);
 assert.equal(heldSink.decision,'held');
 assert.equal(heldSink.reason,'material-or-unclassified-source-finding');
});

test('signature-level base-vs-head unknown delta clears only unchanged zero-sink unknowns and fails closed on new, swapped, sink, or invalid deltas',async()=>{
 const {scanCouncilChangedFiles}=await import('../src/council-taint-evidence.mjs');
 const {compareCouncilUnknowns}=await import('../src/council-finding-delta.mjs');
 const baseSource='export const ok = [1, 2].filter(x => x > 1);\n';
 const movedHead='\n// harmless comment\n'+baseSource;
 const f=facts('src/format-number.mjs',7);
 f.taint=scanCouncilChangedFiles({
  sourceSha:H,
  prNumber:P,
  sources:[{filename:'src/format-number.mjs',source:movedHead}]
 });
 assert.equal(f.taint.reports[0].status,'unknown');

 // Without delta, stays strictly fail-closed.
 assert.equal(evaluateAdaptiveShadow(f).decision,'held');

 // With verified unchanged delta (0 added, 0 sinks, complete), shadow-eligible with explicit count.
 const unchangedDelta=compareCouncilUnknowns({
  baseSha:B,sourceSha:H,filename:'src/format-number.mjs',
  baseSource,headSource:movedHead
 });
 assert.equal(unchangedDelta.complete,true);
 assert.equal(unchangedDelta.added.length,0);
 assert.equal(unchangedDelta.headSinkCount,0);
 assert.ok(unchangedDelta.unchanged.length>=1);
 const cleared=evaluateAdaptiveShadow({...f,unknownDeltas:[unchangedDelta]});
 assert.equal(cleared.decision,'eligible');
 assert.equal(cleared.baselineUnchangedUnknowns,1);
 assert.equal(cleared.authorizesMerge,false);

 // Swapped unknown signature (same count, changed callback predicate) -> held.
 const swappedHead='export const ok = [1, 2].filter(x => x > 2);\n';
 const swappedDelta=compareCouncilUnknowns({
  baseSha:B,sourceSha:H,filename:'src/format-number.mjs',
  baseSource,headSource:swappedHead
 });
 assert.ok(swappedDelta.added.length>=1);
 const swappedFacts={
  ...f,
  taint:scanCouncilChangedFiles({sourceSha:H,prNumber:P,sources:[{filename:'src/format-number.mjs',source:swappedHead}]}),
  unknownDeltas:[swappedDelta]
 };
 assert.equal(evaluateAdaptiveShadow(swappedFacts).decision,'held');

 // New unknown signature added -> held.
 const addedHead=baseSource+'export const extra = [3, 4].map(y => y + 1);\n';
 const addedDelta=compareCouncilUnknowns({
  baseSha:B,sourceSha:H,filename:'src/format-number.mjs',
  baseSource,headSource:addedHead
 });
 assert.ok(addedDelta.added.length>=1);
 const addedFacts={
  ...f,
  taint:scanCouncilChangedFiles({sourceSha:H,prNumber:P,sources:[{filename:'src/format-number.mjs',source:addedHead}]}),
  unknownDeltas:[addedDelta]
 };
 assert.equal(evaluateAdaptiveShadow(addedFacts).decision,'held');

 // Real sink alongside unchanged unknown -> ALWAYS held even if delta claims 0 added.
 const sinkHead=baseSource+'export function run(cmd){ return eval(cmd); }\n';
 const sinkDelta=compareCouncilUnknowns({
  baseSha:B,sourceSha:H,filename:'src/format-number.mjs',
  baseSource,headSource:sinkHead
 });
 assert.ok(sinkDelta.headSinkCount>=1);
 const sinkFacts={
  ...f,
  taint:scanCouncilChangedFiles({sourceSha:H,prNumber:P,sources:[{filename:'src/format-number.mjs',source:sinkHead}]}),
  unknownDeltas:[sinkDelta]
 };
 assert.equal(evaluateAdaptiveShadow(sinkFacts).decision,'held');

 // Invalid provenance/completeness/duplicate/forged authorizesMerge -> held.
 for(const bad of [
  {...unchangedDelta,complete:false},
  {...unchangedDelta,baseSha:'c'.repeat(40)},
  {...unchangedDelta,sourceSha:'d'.repeat(40)},
  {...unchangedDelta,authorizesMerge:true},
  {...unchangedDelta,headSinkCount:1},
  {...unchangedDelta,unchanged:[]}
 ]){
  assert.equal(evaluateAdaptiveShadow({...f,unknownDeltas:[bad]}).decision,'held');
 }
 assert.equal(evaluateAdaptiveShadow({...f,unknownDeltas:[unchangedDelta,unchangedDelta]}).decision,'held');

 // Truncated delta (fewer unchanged signature hashes than report.unknownCount) -> held (PR887-F1).
 const twoUnknownSource='export const a = [1, 2].filter(x => x > 1);\nexport const b = [3, 4].map(y => y + 1);\n';
 const twoUnknownFacts=facts('src/format-number.mjs',7);
 twoUnknownFacts.taint=scanCouncilChangedFiles({
  sourceSha:H,prNumber:P,sources:[{filename:'src/format-number.mjs',source:twoUnknownSource}]
 });
 assert.ok(twoUnknownFacts.taint.reports[0].unknownCount>=2);
 const twoDelta=compareCouncilUnknowns({
  baseSha:B,sourceSha:H,filename:'src/format-number.mjs',
  baseSource:twoUnknownSource,headSource:twoUnknownSource
 });
 assert.equal(evaluateAdaptiveShadow({...twoUnknownFacts,unknownDeltas:[twoDelta]}).decision,'eligible');
 const truncatedDelta={...twoDelta,unchanged:twoDelta.unchanged.slice(0,1)};
 assert.equal(evaluateAdaptiveShadow({...twoUnknownFacts,unknownDeltas:[truncatedDelta]}).decision,'held');

 // Edge-shield path parity in compareCouncilUnknowns.
 const edgeDelta=compareCouncilUnknowns({
  baseSha:B,sourceSha:H,filename:'cloudflare/edge-shield/src/sample.ts',
  baseSource,headSource:movedHead
 });
 assert.equal(edgeDelta.complete,true);
 assert.equal(edgeDelta.added.length,0);
});

test('shared unknown delta helper enforces duplicate rejection, non-string filename rejection, malformed findings rejection, and optional headBlobDigest binding across all three consumers',async()=>{
 const {scanCouncilChangedFiles}=await import('../src/council-taint-evidence.mjs');
 const {compareCouncilUnknowns,buildUnknownDeltaMap,isBaselineUnchangedUnknown}=await import('../src/council-finding-delta.mjs');
 const {buildCouncilAssessmentView}=await import('../src/council-assessment-view.mjs');
 const {planCouncilRemediation}=await import('../src/council-hold-remediation.mjs');
 const twoUnknownSource='export const a = [1, 2].filter(x => x > 1);\nexport const b = [3, 4].map(y => y + 1);\n';
 const f=facts('src/format-number.mjs',7);
 f.taint=scanCouncilChangedFiles({
  sourceSha:H,
  prNumber:P,
  sources:[{filename:'src/format-number.mjs',source:twoUnknownSource}]
 });
 assert.equal(f.taint.reports[0].unknownCount,2);
 const fullDelta=compareCouncilUnknowns({
  baseSha:B,sourceSha:H,filename:'src/format-number.mjs',
  baseSource:twoUnknownSource,headSource:twoUnknownSource
 });
 assert.equal(fullDelta.unchanged.length,2);
 assert.equal(f.taint.reports[0].headBlobDigest,fullDelta.headBlobDigest);
 const {headBlobDigest,...legacyReport}=f.taint.reports[0];
 assert.equal(isBaselineUnchangedUnknown(legacyReport,buildUnknownDeltaMap([fullDelta]),B,H),true);
 const fileEvidence={sourceSha:H,baseSha:B,prNumber:P,complete:true,inventoryComplete:true,files:[{filename:'src/format-number.mjs',status:'modified'}]};
 const viewArgs={sourceSha:H,prNumber:P,isPr:true,fileEvidence,taintEvidence:f.taint};
 const remArgs={result:{prNumber:P,sourceSha:H,baseSha:B,status:'held',securitySensitive:false,reason:'council-not-unanimous',approvedCount:7,holdRoles:[],modelHoldRoles:[]},receipt:f.receipt,taintEvidence:f.taint};

 assert.equal(evaluateAdaptiveShadow({...f,unknownDeltas:[fullDelta]}).decision,'eligible');
 assert.equal(buildCouncilAssessmentView({...viewArgs,unknownDeltas:[fullDelta]}).baselineUnchangedUnknowns,1);
 assert.equal(planCouncilRemediation({...remArgs,unknownDeltas:[fullDelta]}).baselineUnchangedUnknowns,1);

 const truncated={...fullDelta,unchanged:fullDelta.unchanged.slice(0,1)};
 assert.equal(evaluateAdaptiveShadow({...f,unknownDeltas:[truncated]}).decision,'held');
 assert.equal(buildCouncilAssessmentView({...viewArgs,unknownDeltas:[truncated]}).baselineUnchangedUnknowns,0);
 assert.equal(planCouncilRemediation({...remArgs,unknownDeltas:[truncated]}).baselineUnchangedUnknowns,0);

 const conflicting=[fullDelta,{...fullDelta,added:['e'.repeat(64)],headSinkCount:1}];
 assert.equal(buildUnknownDeltaMap(conflicting),null);
 assert.equal(evaluateAdaptiveShadow({...f,unknownDeltas:conflicting}).decision,'held');
 assert.equal(buildCouncilAssessmentView({...viewArgs,unknownDeltas:conflicting}).baselineUnchangedUnknowns,0);
 assert.equal(planCouncilRemediation({...remArgs,unknownDeltas:conflicting}).baselineUnchangedUnknowns,0);

 const badName=[fullDelta,{...fullDelta,filename:null}];
 assert.equal(buildUnknownDeltaMap(badName),null);
 assert.equal(evaluateAdaptiveShadow({...f,unknownDeltas:badName}).decision,'held');
 assert.equal(buildCouncilAssessmentView({...viewArgs,unknownDeltas:badName}).baselineUnchangedUnknowns,0);
 assert.equal(planCouncilRemediation({...remArgs,unknownDeltas:badName}).baselineUnchangedUnknowns,0);

 const badFindingsReport={...f.taint.reports[0],findings:null};
 assert.equal(isBaselineUnchangedUnknown(badFindingsReport,buildUnknownDeltaMap([fullDelta]),B,H),false);

 const malformed={...f.taint,reports:[badFindingsReport]};
 assert.equal(evaluateAdaptiveShadow({...f,taint:malformed,unknownDeltas:[fullDelta]}).decision,'held');
 assert.equal(buildCouncilAssessmentView({...viewArgs,taintEvidence:malformed,unknownDeltas:[fullDelta]}).baselineUnchangedUnknowns,0);
 assert.equal(planCouncilRemediation({...remArgs,taintEvidence:malformed,unknownDeltas:[fullDelta]}).baselineUnchangedUnknowns,0);

 const boundReport={...f.taint.reports[0],headBlobDigest:'f'.repeat(64)};
 const boundTaint={...f.taint,reports:[boundReport]};
 assert.equal(isBaselineUnchangedUnknown(boundReport,buildUnknownDeltaMap([fullDelta]),B,H),false);
 assert.equal(evaluateAdaptiveShadow({...f,taint:boundTaint,unknownDeltas:[fullDelta]}).decision,'held');
 assert.equal(buildCouncilAssessmentView({...viewArgs,taintEvidence:boundTaint,unknownDeltas:[fullDelta]}).baselineUnchangedUnknowns,0);
 assert.equal(planCouncilRemediation({...remArgs,taintEvidence:boundTaint,unknownDeltas:[fullDelta]}).baselineUnchangedUnknowns,0);

 const matchedReport={...f.taint.reports[0],headBlobDigest:fullDelta.headBlobDigest};
 assert.equal(isBaselineUnchangedUnknown(matchedReport,buildUnknownDeltaMap([fullDelta]),B,H),true);
});
