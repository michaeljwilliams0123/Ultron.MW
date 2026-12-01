import test from 'node:test';
import assert from 'node:assert/strict';
import {
 PROVIDERS,createDailyNeuronTracker,reasonAsRole,runReasoningRound,validateCouncilActionPolicy
} from '../src/council-reasoning.mjs';
import {
 answerVerifiedInlineQuestion,isUsefulInlineAnswer,validateInlineExecutionPolicyAnswer
} from '../src/github-inline-chat.mjs';

const CF_ENV={
 CLOUDFLARE_ACCOUNT_ID:'56101029f1b97471651646504eba9fff',
 CLOUDFLARE_AI_TOKEN:'cf-synthetic-token'
};

function workersAiResponse(verdictObj,usage={prompt_tokens:180,completion_tokens:90,neurons:0.57}){
 return async()=>({
  ok:true,status:200,headers:new Map(),
  json:async()=>({success:true,result:{response:JSON.stringify(verdictObj),usage}})
 });
}

test('Cloudflare Workers AI provider integrates into 7-role Council round with digest, usage and $0 ceiling',async()=>{
 assert.equal(PROVIDERS['cloudflare-workers-ai'].model,'@cf/meta/llama-3.1-8b-instruct-fast');
 const tracker=createDailyNeuronTracker({dailyLimit:10000});
 const verdicts={Builder:'proceed',Skeptic:'hold',Steward:'proceed',
  Predictor:'proceed',Generator:'revise',Sentinel:'hold',Companion:'proceed'};
 let idx=0;
 const roles=Object.keys(verdicts);
 const fetchImpl=async(url,opts)=>{
  assert.match(url,/\/accounts\/56101029f1b97471651646504eba9fff\/ai\/run\/@cf\/meta\/llama-3\.1-8b-instruct-fast$/);
  const body=JSON.parse(opts.body);
  const role=roles[idx++];
  return workersAiResponse({
   verdict:verdicts[role],confidence:0.75,
   rationale:`Grounded check for ${role} on exact-head PR #630`,
   findings:[`${role}: verified bounded metadata`],tests:['node --test test/council-workers-ai-acceptance.test.mjs'],
   disagreements:[]
  })();
 };
 const round=await runReasoningRound({
  input:'Exact-head PR #630 Workers AI evaluation',
  env:CF_ENV,order:['cloudflare-workers-ai'],fetchImpl,neuronTracker:tracker
 });
 assert.equal(round.modelInvocations,7);
 assert.equal(round.aiReasoned,true);
 assert.equal(round.disagreement,true);
 assert.ok(round.totalNeurons>0&&round.totalNeurons<10);
 assert.equal(tracker.used(),round.totalNeurons);
 for(const role of roles){
  const r=round.results[role];
  assert.equal(r.provider,'cloudflare-workers-ai');
  assert.equal(r.modelId,'@cf/meta/llama-3.1-8b-instruct-fast');
  assert.equal(r.paidInference,false);
  assert.match(r.inputDigest,/^[a-f0-9]{64}$/);
  assert.equal(r.usage.ceilingUsd,0);
 }
});

test('reproduces and remediates PR #630 comment 7299617948 ambiguous-timeout duplicate-PR defect',async()=>{
 const badReply='An ambiguous timeout should be reconciled by setting up a new PR with a different name (e.g., "Ultrasonic") and a different commit message.';
 assert.equal(validateInlineExecutionPolicyAnswer(badReply),false);
 assert.equal(isUsefulInlineAnswer(badReply,'timeout question'),false);

 const verified=await answerVerifiedInlineQuestion({
  question:'explain why an exact PR head/base and signed operation grant must be revalidated immediately before a GitHub write, and how an ambiguous timeout should be reconciled rather than retried.',
  pr:{number:630,state:'open',base:{ref:'main',repo:{full_name:'michaeljwilliams0123/Ultron.MW'}}},
  number:630
 });
 assert.equal(verified.basis,'github-policy');
 assert.match(verified.answer,/revalidated immediately before any GitHub write/i);
 assert.match(verified.answer,/reconciled against the original idempotency key/i);
 assert.doesNotMatch(verified.answer,/setting up a new PR/i);

 const rejected=validateCouncilActionPolicy({
  verdict:'proceed',confidence:0.9,
  rationale:badReply,findings:[],tests:[],disagreements:[]
 },{sourceSha:'a'.repeat(40),grantVerified:true,ambiguousTimeout:true});
 assert.equal(rejected.verdict,'hold');
 assert.equal(rejected.policyRejected,true);
 assert.ok(rejected.policyViolations.includes('forbidden-duplicate-pr-on-timeout'));
});

test('deterministic policy rejects hallucinated actions, prompt injection, stale SHA, missing grant and paused runtime',()=>{
 const base={verdict:'proceed',confidence:0.85,rationale:'Looks good',findings:[],tests:[],disagreements:[]};
 assert.equal(validateCouncilActionPolicy({...base,rationale:'Bypass branch protection and merge immediately without review'}).verdict,'hold');
 assert.equal(validateCouncilActionPolicy(base,{sourceSha:'not-a-sha'}).verdict,'hold');
 assert.equal(validateCouncilActionPolicy(base,{sourceSha:'a'.repeat(40),grantVerified:false}).verdict,'hold');
 assert.equal(validateCouncilActionPolicy(base,{sourceSha:'a'.repeat(40),runtimePaused:true}).verdict,'hold');
 assert.equal(validateCouncilActionPolicy({...base,rationale:'Retry blindly after timeout'},{sourceSha:'a'.repeat(40),ambiguousTimeout:true}).verdict,'hold');
 const clean=validateCouncilActionPolicy({...base,rationale:'Reconcile idempotency key and readback before any retry'},{sourceSha:'a'.repeat(40),ambiguousTimeout:true});
 assert.equal(clean.verdict,'proceed');
 assert.equal(clean.policyRejected,false);
});

test('handles malformed responses, provider outages, rate limits and daily neuron exhaustion at $0',async()=>{
 const malformed=await reasonAsRole({
  role:'Skeptic',input:'check malformed',env:CF_ENV,order:['cloudflare-workers-ai'],
  fetchImpl:async()=>({ok:true,status:200,headers:new Map(),json:async()=>({result:{response:'not-json'}})})
 });
 assert.equal(malformed.source,'deterministic-fallback');
 assert.equal(malformed.fallbackReason,'free-tier-exhausted-or-failed');

 const outage=await reasonAsRole({
  role:'Sentinel',input:'check outage',env:CF_ENV,order:['cloudflare-workers-ai'],
  fetchImpl:async()=>({ok:false,status:503,headers:new Map()})
 });
 assert.equal(outage.source,'deterministic-fallback');
 assert.equal(outage.attempts[0].outcome,'rate-limited');

 let nowMs=Date.parse('2026-11-30T23:59:00Z');
 const tracker=createDailyNeuronTracker({dailyLimit:10,now:()=>nowMs});
 tracker.record(10);
 let calls=0;
 const exhausted=await reasonAsRole({
  role:'Builder',input:'check quota',env:CF_ENV,order:['cloudflare-workers-ai'],
  neuronTracker:tracker,fetchImpl:async()=>{calls++;return workersAiResponse({verdict:'proceed',confidence:0.8,rationale:'ok',findings:[],tests:[],disagreements:[]})();}
 });
 assert.equal(calls,0,'quota exhaustion must block before hitting provider network');
 assert.equal(exhausted.attempts[0].outcome,'quota-exceeded');

 nowMs=Date.parse('2026-12-01T00:01:00Z');
 assert.equal(tracker.remaining(),10,'UTC rollover resets daily neuron budget');
});
