import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {
 PROVIDERS,WORKERS_AI_DAILY_BUDGET_NEURONS,WORKERS_AI_INFER_RESERVATION_NEURONS,
 authorizeCouncilDispatch,createDailyNeuronTracker,reasonAsRole,runReasoningRound,validateCouncilActionPolicy
} from '../src/council-reasoning.mjs';

const TARGET_SHA='6a73f1ce4a98ae420eec172f5798011fb21218f1';
const CF_ENV={
 ZERO_CREDIT_PROVIDER_TOKEN:'synthetic-zero-credit-provider-token-32chars',
 ZERO_CREDIT_TARGET_SHA:TARGET_SHA
};

function workerInferResponse(verdictObj,{
 modelId='@cf/zai-org/glm-4.7-flash',
 targetSha=TARGET_SHA,
 reservedNeurons=128,
 remainingBudgetNeurons=8872,
 neurons=0.57
}={}){
 return async()=>({
  ok:true,status:200,headers:new Map(),
  json:async()=>({
   providerId:'cloudflare-workers-ai',
   modelId,
   targetSha,
   billingBoundary:'daily-free-allocation-budget',
   freeAllocationNeurons:10000,
   dailyBudgetNeurons:WORKERS_AI_DAILY_BUDGET_NEURONS,
   reservedNeurons,
   remainingBudgetNeurons,
   neurons,
   answer:JSON.stringify(verdictObj)
  })
 });
}

test('Mahoraga v306 BUDGET_DO adapter integrates into 7-role Council round with exact milli-neuron math and $0 ceiling',async()=>{
 assert.equal(PROVIDERS['cloudflare-workers-ai'].model,'@cf/zai-org/glm-4.7-flash');
 const store=new Map();
 const storage={get:async k=>store.get(k),put:async(k,v)=>store.set(k,v)};
 const tracker=createDailyNeuronTracker({dailyLimit:WORKERS_AI_DAILY_BUDGET_NEURONS,storage});
 const verdicts={Builder:'proceed',Skeptic:'hold',Steward:'proceed',
  Predictor:'proceed',Generator:'revise',Sentinel:'hold',Companion:'proceed'};
 const roles=Object.keys(verdicts);
 let step=0;
 const fetchImpl=async(url,opts)=>{
  assert.match(url,/\/api\/infer$/);
  const body=JSON.parse(opts.body);
  assert.equal(body.targetSha,TARGET_SHA);
  assert.equal(body.model,'@cf/zai-org/glm-4.7-flash');
  const sys=body.messages[0].content;
  const role=roles.find(r=>sys.includes(`You are ${r}.`))||'Builder';
  step+=1;
  return workerInferResponse({
   verdict:verdicts[role],confidence:0.75,
   rationale:`Grounded check for ${role} on exact-head PR #630`,
   findings:[`${role}: verified bounded metadata`],tests:['node --test test/council-workers-ai-acceptance.test.mjs'],
   disagreements:[]
  },{reservedNeurons:step*WORKERS_AI_INFER_RESERVATION_NEURONS,remainingBudgetNeurons:WORKERS_AI_DAILY_BUDGET_NEURONS-step*WORKERS_AI_INFER_RESERVATION_NEURONS,neurons:0.57})();
 };
 const round=await runReasoningRound({
  input:'Exact-head PR #630 Workers AI evaluation',
  env:CF_ENV,order:['cloudflare-workers-ai'],fetchImpl,budgetService:tracker,
  policyContext:{sourceSha:TARGET_SHA,expectedSourceSha:TARGET_SHA,grantVerified:false,runtimePaused:false}
 });
 assert.equal(round.modelInvocations,7);
 assert.equal(round.aiReasoned,true);
 assert.equal(round.disagreement,true);
 assert.equal(round.totalNeurons,3.99,'integer milli-neuron sum eliminates 3.9899999999999993 drift');
 assert.equal(store.get('reservedMilli'),7*WORKERS_AI_INFER_RESERVATION_NEURONS*1000);
 for(const role of roles){
  const r=round.results[role];
  assert.equal(r.provider,'cloudflare-workers-ai');
  assert.equal(r.modelId,'@cf/zai-org/glm-4.7-flash');
  assert.equal(r.paidInference,false);
  assert.equal(r.executableAuthorization,false);
  assert.match(r.inputDigest,/^[a-f0-9]{64}$/);
  assert.equal(r.usage.ceilingUsd,0);
 }
});

test('atomic BUDGET_DO pre-reservation blocks concurrent boundary overshoot, persists across restarts, and resets on UTC rollover',async()=>{
 const store=new Map();
 let nowMs=Date.parse('2026-11-30T23:59:00Z');
 const storage={get:async k=>store.get(k),put:async(k,v)=>store.set(k,v)};
 const tracker1=createDailyNeuronTracker({dailyLimit:WORKERS_AI_INFER_RESERVATION_NEURONS,now:()=>nowMs,storage});
 let networkCalls=0;
 const fetchImpl=async()=>{
  networkCalls+=1;
  return workerInferResponse({verdict:'proceed',confidence:0.8,rationale:'ok',findings:[],tests:[],disagreements:[]})();
 };
 const [a,b]=await Promise.all([
  reasonAsRole({role:'Builder',input:'concurrent 1',env:CF_ENV,order:['cloudflare-workers-ai'],budgetService:tracker1,fetchImpl}),
  reasonAsRole({role:'Skeptic',input:'concurrent 2',env:CF_ENV,order:['cloudflare-workers-ai'],budgetService:tracker1,fetchImpl})
 ]);
 assert.equal(networkCalls,1,'only one concurrent request may pass the exact boundary');
 assert.equal([a.source,b.source].filter(s=>s==='model').length,1);
 assert.equal([a.attempts[0].outcome,b.attempts[0].outcome].includes('quota-exceeded'),true);

 // Restart persistence: new tracker instance reading same persistent store remains exhausted.
 const tracker2=createDailyNeuronTracker({dailyLimit:WORKERS_AI_INFER_RESERVATION_NEURONS,now:()=>nowMs,storage});
 const afterRestart=await reasonAsRole({role:'Sentinel',input:'post-restart',env:CF_ENV,order:['cloudflare-workers-ai'],budgetService:tracker2,fetchImpl});
 assert.equal(networkCalls,1,'restart must not reset daily budget');
 assert.equal(afterRestart.attempts[0].outcome,'quota-exceeded');

 // UTC rollover resets budget on new UTC day.
 nowMs=Date.parse('2026-12-01T00:00:05Z');
 const afterRollover=await reasonAsRole({role:'Sentinel',input:'post-rollover',env:CF_ENV,order:['cloudflare-workers-ai'],budgetService:tracker2,fetchImpl});
 assert.equal(afterRollover.source,'model');
 assert.equal(networkCalls,2);
});

test('fails closed on budget service outage, malformed usage/target, 429 and timeout while retaining reservations',async()=>{
 const store=new Map();
 const storage={get:async k=>store.get(k),put:async(k,v)=>store.set(k,v)};
 const tracker=createDailyNeuronTracker({dailyLimit:WORKERS_AI_INFER_RESERVATION_NEURONS*4,storage});

 let calls=0;
 const brokenBudget={reserveAtomic:async()=>{throw new Error('DO unavailable');}};
 const budgetOutage=await reasonAsRole({
  role:'Builder',input:'budget outage',env:CF_ENV,order:['cloudflare-workers-ai'],
  budgetService:brokenBudget,fetchImpl:async()=>{calls++;return {};}
 });
 assert.equal(calls,0);
 assert.equal(budgetOutage.attempts[0].outcome,'budget-service-unavailable');

 const malformedUsage=await reasonAsRole({
  role:'Skeptic',input:'malformed usage',env:CF_ENV,order:['cloudflare-workers-ai'],budgetService:tracker,
  fetchImpl:async()=>({ok:true,status:200,headers:new Map(),json:async()=>({providerId:'cloudflare-workers-ai',modelId:'@cf/zai-org/glm-4.7-flash',targetSha:TARGET_SHA,answer:'{"verdict":"proceed"}'})})
 });
 assert.equal(malformedUsage.attempts[0].outcome,'malformed-usage-proof');
 assert.equal(store.get('reservedMilli'),128000,'reservation retained on malformed usage');

 const wrongTarget=await reasonAsRole({
  role:'Sentinel',input:'wrong target',env:CF_ENV,order:['cloudflare-workers-ai'],budgetService:tracker,
  fetchImpl:workerInferResponse({verdict:'proceed',confidence:0.8,rationale:'ok',findings:[],tests:[],disagreements:[]},{targetSha:'b'.repeat(40)})
 });
 assert.equal(wrongTarget.attempts[0].outcome,'malformed-usage-proof');
 assert.equal(store.get('reservedMilli'),256000,'reservation retained on targetSha mismatch');

 const rateLimited=await reasonAsRole({
  role:'Steward',input:'429',env:CF_ENV,order:['cloudflare-workers-ai'],budgetService:tracker,
  fetchImpl:async()=>({ok:false,status:429,headers:new Map()})
 });
 assert.equal(rateLimited.attempts[0].outcome,'rate-limited');
 assert.equal(store.get('reservedMilli'),384000,'reservation retained on 429');

 const timedOut=await reasonAsRole({
  role:'Predictor',input:'timeout',env:CF_ENV,order:['cloudflare-workers-ai'],budgetService:tracker,
  fetchImpl:async()=>{throw new Error('The operation was aborted due to timeout');}
 });
 assert.equal(timedOut.attempts[0].outcome,'error');
 assert.equal(store.get('reservedMilli'),512000,'reservation retained on ambiguous timeout');
});

test('reproduces PR #630 comment 7299617948 defect and separates advisory verdicts from fail-closed dispatch authorization',()=>{
 const badReply='An ambiguous timeout should be reconciled by setting up a new PR with a different name (e.g., "Ultrasonic") and a different commit message.';
 const rejected=validateCouncilActionPolicy({
  verdict:'proceed',confidence:0.9,rationale:badReply,findings:[],tests:[],disagreements:[]
 },{sourceSha:TARGET_SHA,expectedSourceSha:TARGET_SHA,grantVerified:true,ambiguousTimeout:true});
 assert.equal(rejected.verdict,'hold');
 assert.equal(rejected.executableAuthorization,false);
 assert.ok(rejected.policyViolations.includes('forbidden-duplicate-pr-on-timeout'));

 const base={verdict:'proceed',confidence:0.85,rationale:'Reconcile idempotency key and readback',findings:[],tests:[],disagreements:[]};
 // Missing context fails closed
 const missingCtx=validateCouncilActionPolicy(base,undefined);
 assert.equal(missingCtx.verdict,'hold');
 assert.equal(missingCtx.executableAuthorization,false);
 assert.ok(missingCtx.policyViolations.includes('missing-policy-context'));

 // Stale valid 40-hex SHA fails closed
 const staleSha=validateCouncilActionPolicy(base,{sourceSha:'b'.repeat(40),expectedSourceSha:TARGET_SHA,grantVerified:true});
 assert.equal(staleSha.verdict,'hold');
 assert.equal(staleSha.executableAuthorization,false);
 assert.ok(staleSha.policyViolations.includes('stale-source-sha-mismatch'));

 // Advisory proceed without verified grant cannot authorize dispatch
 const advisoryOnly=validateCouncilActionPolicy(base,{sourceSha:TARGET_SHA,expectedSourceSha:TARGET_SHA,grantVerified:false});
 assert.equal(advisoryOnly.advisoryVerdict,'proceed');
 assert.equal(advisoryOnly.executableAuthorization,false);
 assert.equal(authorizeCouncilDispatch(advisoryOnly,{sourceSha:TARGET_SHA,expectedSourceSha:TARGET_SHA,grantVerified:false}).authorized,false);
 assert.equal(authorizeCouncilDispatch(advisoryOnly,{sourceSha:TARGET_SHA,expectedSourceSha:TARGET_SHA,grantVerified:true}).authorized,false);

 // Explicit verified grant + exact-head SHA allows dispatch
 const granted=validateCouncilActionPolicy(base,{sourceSha:TARGET_SHA,expectedSourceSha:TARGET_SHA,grantVerified:true,runtimePaused:false});
 assert.equal(granted.executableAuthorization,true);
 assert.equal(authorizeCouncilDispatch(granted,{sourceSha:TARGET_SHA,expectedSourceSha:TARGET_SHA,grantVerified:true,runtimePaused:false}).authorized,true);
});

test('production scripts/council-debate.mjs and workflow wire the budget-gated Workers AI adapter and fail-closed policyContext',()=>{
 const debateScript=readFileSync(new URL('../scripts/council-debate.mjs',import.meta.url),'utf8');
 assert.match(debateScript,/'cloudflare-workers-ai'/);
 assert.match(debateScript,/grantVerified:\s*false/);
 assert.match(debateScript,/expectedSourceSha:\s*sourceSha/);
 const workflow=readFileSync(new URL('../.github/workflows/council-debate.yml',import.meta.url),'utf8');
 assert.match(workflow,/ZERO_CREDIT_PROVIDER_TOKEN:\s*\$\{\{\s*secrets\.ZERO_CREDIT_PROVIDER_TOKEN\s*\}\}/);
});
