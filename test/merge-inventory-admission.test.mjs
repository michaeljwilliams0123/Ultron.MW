import test from 'node:test';
import assert from 'node:assert/strict';
import {classifyMergeInventoryEvidence} from '../src/merge-inventory-admission.mjs';
const head='a'.repeat(40),base='b'.repeat(40),digest='c'.repeat(64);
const pr={number:655,head:{sha:head},base:{sha:base}};
const observation={ok:true,schema:'ultron.merge-inventory-observation.v1',repositoryId:1424939667,prNumber:655,headSha:head,baseSha:base,digest,count:1,paths:['src/ordinary-fix.mjs'],authorizesMerge:false};
const files=filename=>({complete:true,files:[{filename,status:'modified'}]});
const assess=(observed=observation,fileData=files('src/ordinary-fix.mjs'),target=pr)=>classifyMergeInventoryEvidence({pr:target,observation:observed,filesData:fileData});
test('C independently observed inventory and trusted PR list agree on an ordinary path, diagnostic only',()=>{
 const r=assess();assert.equal(r.status,'observed-routine-paths');assert.equal(r.authorizesMerge,false);assert.equal(r.productionAccepted,false);assert.equal(r.inventoryDigest,digest);
});
for(const [name,patch] of Object.entries({wrongHead:{headSha:base},wrongBase:{baseSha:head},wrongPr:{prNumber:654},foreignRepo:{repositoryId:1},badCount:{count:2},badDigest:{digest:'invalid'},authorizing:{authorizesMerge:true},incomplete:{ok:false},wrongPath:{paths:['src/other.mjs']},duplicate:{paths:['src/ordinary-fix.mjs','src/ordinary-fix.mjs'],count:2}})){
 test('C rejects '+name,()=>{const r=assess({...observation,...patch});assert.equal(r.status,'held');assert.equal(r.authorizesMerge,false);});
}
for(const path of ['src/merge-change-inventory.mjs','src/merge-inventory-provider.mjs','src/local-merge-inventory.mjs','src/merge-inventory-admission.mjs','cloud/hatchable/lib/standing-merge-policy.js','cloud/hatchable/lib/standing-merge-enrollment.js','cloud/hatchable/lib/chat-executor.js','cloud/hatchable/migrations/0057_disabled_merge_enrollment.sql','.gitlab-ci.yml','src/security/ast_taint_analyzer.mjs','.github/workflows/verify.yml']){
 test('C trust-root path excluded '+path,()=>{const r=assess({...observation,paths:[path]},files(path));assert.equal(r.status,'held');assert.equal(r.reason,'independent-review-required');assert.equal(r.authorizesMerge,false);});
}
test('C incomplete, renamed and inconsistent file evidence is not eligible',()=>{
 for(const f of [{complete:false,files:files('src/ordinary-fix.mjs').files},{complete:true,files:[{filename:'src/ordinary-fix.mjs',previous_filename:'src/authorization.mjs',status:'renamed'}]},{complete:true,files:[]}]){
  assert.equal(assess(observation,f).status,'held');
 }
});


test('trusted-main Gate App workflow collects inventory diagnostic without granting authority',async()=>{
 const {readFile}=await import('node:fs/promises');
 const workflow=await readFile(new URL('../.github/workflows/council-required-status.yml',import.meta.url),'utf8');
 const evaluator=await readFile(new URL('../scripts/enforce-council-acceptance.mjs',import.meta.url),'utf8');
 assert.match(workflow,/observeMergeInventory\(\{prNumber:pr\.number,baseSha:pr\.base\.sha,headSha:pr\.head\.sha/);
 assert.match(workflow,/COUNCIL_MERGE_INVENTORY_FILE/);
 assert.match(evaluator,/classifyMergeInventoryEvidence\(\{pr,observation:read\(process\.env\.COUNCIL_MERGE_INVENTORY_FILE\),filesData\}\)/);
 assert.match(evaluator,/JSON\.stringify\(\{\.\.\.result,adaptiveShadow,mergeInventoryDiagnostic\}/);
 assert.match(evaluator,/const pass=gatePasses\(result,pr\?\.head\?\.sha,pr\?\.number\)/);
});
