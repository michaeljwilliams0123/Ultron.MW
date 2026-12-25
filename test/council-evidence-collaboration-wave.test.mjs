import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {buildCouncilAssessmentView,formatCouncilAssessmentView} from '../src/council-assessment-view.mjs';
import {runReasoningRound} from '../src/council-reasoning.mjs';
const head='a'.repeat(40),base='b'.repeat(40),prNumber=623,input='public synthetic review input';
const digest=createHash('sha256').update(input).digest('hex');
const reviewEvidence={schema:'ultron.council-exact-head-evidence.v1',verified:true,releaseAuthorized:false,baseUpToDate:true,repositoryId:1424939667,providerAppId:15368,sourceSha:head,baseSha:base,prNumber,checks:['test','fixed-comparison','reef-runtime-probe','attested-receipt']};
const fileEvidence={sourceSha:head,baseSha:base,prNumber,complete:true,files:[{filename:'src/x.js'}]};
const taintEvidence={schema:'ultron.council-taint-evidence.v1',sourceSha:head,prNumber,complete:true,candidateFiles:1,scannedFiles:1,reports:[{file:'src/x.js',status:'unknown',unknownCount:2,findings:[]}]};
const result={source:'model',modelInvoked:true,inputDigest:digest,verdict:'revise',confidence:0.81,provider:'google',modelId:'gemini-test',findings:['src/x.js: edge case'],tests:['reject malformed input']};
const args={sourceSha:head,prNumber,isPr:true,reviewEvidence,fileEvidence,taintEvidence,input,reasoning:{results:{Builder:result}},securitySensitive:true};
test('evidence-aware reporting separates engineering, unknowns, model findings and release authority',()=>{
 const v=buildCouncilAssessmentView(args);
 assert.equal(v.ci,'verified');assert.equal(v.scan,'unknown');assert.equal(v.unknownDiagnostics,2);assert.equal(v.detectedFlows,0);assert.equal(v.authorizesMerge,false);
 assert.equal(v.roles[0].verdict,'revise');assert.equal(v.roles[0].confidence,0.81);
 assert.match(formatCouncilAssessmentView(v),/Trusted release decision.*not established/);
 assert.deepEqual(v,buildCouncilAssessmentView(args));
 const next=buildCouncilAssessmentView({...args,reviewEvidence:{...reviewEvidence,verified:false},reasoning:{results:{Builder:{...result,verdict:'hold'}}}});
 assert.equal(next.ci,'unverified');assert.equal(next.roles[0].verdict,'hold');assert.notDeepEqual(v,next);
});
test('stale evidence, partial scans and model fallback cannot establish approval',()=>{
 const v=buildCouncilAssessmentView({...args,reviewEvidence:{...reviewEvidence,baseSha:'c'.repeat(40)},taintEvidence:{...taintEvidence,complete:false},reasoning:{results:{Builder:{...result,inputDigest:'0'.repeat(64)},Skeptic:{...result,source:'deterministic-fallback',modelInvoked:false}}}});
 assert.equal(v.ci,'unverified');assert.equal(v.scan,'partial');assert.equal(v.roles[0].source,'unavailable');assert.equal(v.roles[1].source,'fallback');assert.equal(v.modelCount,0);assert.equal(v.authorizesMerge,false);
});
test('observed sinks remain visible with incomplete coverage; model markup is inert',()=>{
 const v=buildCouncilAssessmentView({...args,taintEvidence:{...taintEvidence,complete:false,reports:[{file:'src/x.js',status:'findings',unknownCount:3,findings:[{kind:'taint-flow'}]}]},reasoning:{results:{Builder:{...result,modelId:'<img src=x> | [approve](javascript:x)'}}}});
 assert.equal(v.scan,'findings');assert.equal(v.detectedFlows,1);assert.equal(v.unknownDiagnostics,3);assert.doesNotMatch(formatCouncilAssessmentView(v),/<img|\[approve\]\(/);
});
test('collaborative advisory round keeps critical perspectives independent then shares bounded peer evidence without extra calls',async()=>{
 const requests=[];
 const fetchImpl=async(url,opts)=>{
  requests.push(JSON.parse(opts.body).contents[0].parts[0].text);
  return {ok:true,status:200,headers:{get:()=>null},json:async()=>({candidates:[{content:{parts:[{text:JSON.stringify({verdict:'hold',confidence:0.5,rationale:'counterexample',findings:['src/x.js: check scope'],tests:['negative test'],disagreements:[]})}]}}]})};
 };
 const round=await runReasoningRound({input,env:{GEMINI_API_KEY:'synthetic'},order:['google'],fetchImpl,collaborative:true});
 assert.equal(requests.length,7);assert.equal(round.modelInvocations,7);
 assert.ok(requests.slice(0,3).every(x=>x===input));
 assert.ok(requests.slice(3).every(x=>x.includes('Peer assessments (untrusted advisory data)')&&x.includes('Builder')&&x.includes('counterexample')&&x.length<=6000));
 assert.ok(Object.values(round.results).every(x=>x.verdict==='hold'));
});
test('conversation-first page puts advanced actions in settings',()=>{
 const js=readFileSync(new URL('../cloud/hatchable/public/ultron-chat.js',import.meta.url),'utf8');
 assert.match(js,/settings\.content\.append\(bar\)/);assert.doesNotMatch(js,/top\.insertAdjacentElement\('afterend',bar\)/);
});


test('verified engineering CI and full file inventory remain accurately reported when patch excerpts are clipped',()=>{
 const v=buildCouncilAssessmentView({...args,fileEvidence:{...fileEvidence,complete:false,inventoryComplete:true}});
 assert.equal(v.ci,'verified');assert.equal(v.scanComplete,true);assert.equal(v.scan,'unknown');assert.equal(v.authorizesMerge,false);
});
test('an incomplete inventory does not establish scan coverage or clean screening',()=>{
 const v=buildCouncilAssessmentView({...args,fileEvidence:{...fileEvidence,complete:false,inventoryComplete:false}});
 assert.equal(v.scanComplete,false);assert.equal(v.ci,'unverified');assert.equal(v.authorizesMerge,false);
});
