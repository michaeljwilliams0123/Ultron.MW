import test from 'node:test';
import assert from 'node:assert/strict';
import {runReasoningRound} from '../src/council-reasoning.mjs';
import {compareCouncilUnknowns} from '../src/council-finding-delta.mjs';
const sha='a'.repeat(40),base='b'.repeat(40);
test('PR reasoning defers before verified CI without any inference calls',async()=>{
 let calls=0;
 const r=await runReasoningRound({input:'public source',inferenceAllowed:false,env:{GEMINI_API_KEY:'test',GROQ_API_KEY:'test'},fetchImpl:async()=>{calls++;throw Error('unexpected call')}});
 assert.equal(calls,0);assert.equal(r.modelInvocations,0);
 assert.ok(Object.values(r.results).every(v=>v.source==='deterministic-fallback'&&v.fallbackReason==='ci-not-verified'));
});
test('verified CI with incomplete file context defers inference without misreporting CI',async()=>{
 let calls=0;
 const r=await runReasoningRound({input:'public source',inferenceAllowed:false,inferenceBlockedReason:'file-context-incomplete',env:{GEMINI_API_KEY:'test',GROQ_API_KEY:'test'},fetchImpl:async()=>{calls++;throw Error('unexpected call')}});
 assert.equal(calls,0);assert.equal(r.modelInvocations,0);
 assert.ok(Object.values(r.results).every(v=>v.source==='deterministic-fallback'&&v.fallbackReason==='file-context-incomplete'));
});
const compare=(oldSource,newSource)=>compareCouncilUnknowns({baseSha:base,sourceSha:sha,filename:'src/example.mjs',baseSource:oldSource,headSource:newSource});
test('line moves retain fingerprints, changed callback context is not waived',()=>{
 const old='function run(){ invoke(x=>x+1); }';
 const moved=compare(old,'\n\n'+old);
 assert.equal(moved.complete,true);assert.ok(moved.unchanged.length>0);assert.equal(moved.added.length,0);
 const changed=compare(old,'function run(){ invoke(x=>x+2); }');
 assert.ok(changed.added.length>0);assert.equal(changed.authorizesMerge,false);
});
test('missing source, parser error, and new dangerous sinks remain visible',()=>{
 assert.equal(compare(null,'invoke(x=>x);').complete,false);
 assert.equal(compare('function {','invoke(x=>x);').complete,false);
 const r=compare('invoke(x=>x);','invoke(x=>x); eval(req.body.code);');
 assert.ok(r.headSinkCount>0);assert.equal(r.authorizesMerge,false);
});
