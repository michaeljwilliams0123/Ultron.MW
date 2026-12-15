import test from 'node:test';
import assert from 'node:assert/strict';
import {scanCouncilChangedFiles,scanCouncilChangedFilesInBatches,COUNCIL_SOURCE_SCAN_CAP,formatCouncilTaintEvidence} from '../src/council-taint-evidence.mjs';
const sha='a'.repeat(40);
test('exact-head AST taint scan identifies real command sink without showing source or tokens',()=>{
 const source="import {exec} from 'node:child_process';\nconst cmd = req.body.command;\nexec(cmd);";
 const e=scanCouncilChangedFiles({sourceSha:sha,prNumber:460,sources:[{
  filename:'src/handler.mjs',source}]});
 assert.equal(e.reports[0].status,'findings');
 assert.ok(e.reports[0].findings.some(x=>x.sink==='exec'));
 const v=formatCouncilTaintEvidence(e);
 assert.match(v,/handler\.mjs/);
 assert.match(v,/exec/);
 assert.doesNotMatch(v,/req\.body\.command/);
});
test('parser failure and missing source never imply a clean security result',()=>{
 const e=scanCouncilChangedFiles({sourceSha:sha,prNumber:460,sources:[
  {filename:'src/invalid.js',source:'function {'},
  {filename:'src/missing.ts',source:null}
 ]});
 assert.equal(e.complete,false);
 assert.deepEqual(e.reports.map(x=>x.status),['parse-error','source-unavailable']);
});
test('malicious path and untrusted source bytes stay out of model summary',()=>{
 const e=scanCouncilChangedFiles({sourceSha:sha,prNumber:460,sources:[
  {filename:'../priv.pem',source:'private'},
  {filename:'src/a.mjs',source:"const credential='ghp_"+"z".repeat(35)+"';"}
 ]});
 assert.equal(e.reports.length,1);
 const text=formatCouncilTaintEvidence(e);
 assert.doesNotMatch(text,/ghp_z|credential/);
 assert.throws(()=>scanCouncilChangedFiles({sourceSha:'bad',prNumber:460,sources:[]}),/taint-input-invalid/);
});

test('bounded scan reports omitted candidates and callback limitation without raw source',()=>{
 const source='customInvoke(x => x+1);';
 const e=scanCouncilChangedFiles({sourceSha:sha,prNumber:460,candidateTotal:15,maxFiles:12,sources:[
  {filename:'cloudflare/edge-shield/src/handler.ts',source}
 ]});
 assert.equal(e.candidateFiles,15);
 assert.equal(e.complete,false);
 assert.equal(e.reports[0].file,'cloudflare/edge-shield/src/handler.ts');
 assert.ok(e.reports[0].unknownKinds.includes('callback-analysis-incomplete'));
 assert.doesNotMatch(JSON.stringify(e),/x\+1/);
});

const batchSources=n=>Array.from({length:n},(_,i)=>({filename:'src/fixture-'+i+'.mjs',source:'const x=1;'}));
const scanBatch=(sources,candidateTotal=sources.length)=>scanCouncilChangedFilesInBatches({sourceSha:sha,prNumber:613,sources,candidateTotal});
test('all thirteen changed files are scanned across the per-batch cap',()=>{
 const sources=batchSources(13);
 const old=scanCouncilChangedFiles({sourceSha:sha,prNumber:613,sources,maxFiles:12});
 assert.equal(old.complete,false);
 assert.equal(old.scannedFiles,12);
 const e=scanBatch(sources);
 assert.equal(e.complete,true);
 assert.equal(e.scannedFiles,13);
 assert.deepEqual(e.reports.map(r=>r.file),sources.map(r=>r.filename));
});
test('findings in the final batch are retained for the existing gate',()=>{
 const sources=batchSources(13);
 sources[12].source="import {exec} from 'node:child_process';\nexec(req.body.command);";
 const e=scanBatch(sources);
 assert.equal(e.complete,true);
 assert.equal(e.reports[12].status,'findings');
 assert.ok(e.reports[12].findings.some(f=>f.sink==='exec'));
});
test('unavailable or malformed final-batch source remains incomplete',()=>{
 for(const source of [null,'function {']){
  const sources=batchSources(13);sources[12].source=source;
  assert.equal(scanBatch(sources).complete,false);
 }
});
test('duplicate, rejected path or omitted candidate cannot satisfy coverage',()=>{
 const duplicate=batchSources(13);duplicate[12]=duplicate[0];
 assert.equal(scanBatch(duplicate).complete,false);
 const rejected=batchSources(13);rejected[12].filename='../not-source.mjs';
 assert.equal(scanBatch(rejected).complete,false);
 assert.equal(scanBatch(batchSources(13),14).complete,false);
});
test('global cap stays bounded and fails closed above the inventory limit',()=>{
 const sources=batchSources(COUNCIL_SOURCE_SCAN_CAP);
 assert.equal(scanBatch(sources).complete,true);
 assert.equal(scanBatch(sources,COUNCIL_SOURCE_SCAN_CAP+1).complete,false);
 assert.throws(()=>scanBatch(batchSources(COUNCIL_SOURCE_SCAN_CAP+1)),/taint-input-invalid/);
 assert.equal(scanBatch([]).complete,true);
});

test('relay source coverage includes both entrypoints and retains detected flows',()=>{
 const sources=[
  {filename:'cloudflare/agent-relay/worker.mjs',source:"import {exec} from 'node:child_process'; exec(req.body.command);"},
  {filename:'cloudflare/agent-relay/worker-v3.mjs',source:'export const version=3;'},
  {filename:'test/agent-relay-v3.test.mjs',source:'const fixture=1;'}
 ];
 const e=scanBatch(sources);
 assert.equal(e.complete,true);
 assert.equal(e.scannedFiles,3);
 assert.equal(e.reports[0].status,'findings');
 assert.equal(e.reports[0].findings[0].sink,'exec');
 assert.equal(scanBatch([{filename:'cloudflare/agent-relay/../secret.js',source:'const x=1;'}]).complete,false);
 assert.equal(scanBatch([{filename:'cloudflare/agent-relay-extra/worker.mjs',source:'const x=1;'}]).complete,false);
});

test('edge-shield runtime tests are included in the exact-head scan and never silently dropped',()=>{
 const filename='cloudflare/edge-shield/test/static-assets-runtime.test.mjs';
 const source='const fixture=1;';
 const e=scanBatch([{filename,source}]);
 assert.equal(e.complete,true);
 assert.equal(e.scannedFiles,1);
 assert.equal(e.reports[0].file,filename);
 const material=scanBatch([{filename,source:"import {exec} from 'node:child_process'; exec(req.body.command);"}]);
 assert.equal(material.complete,true);
 assert.equal(material.reports[0].status,'findings');
 assert.equal(scanBatch([{filename,source:null}]).complete,false);
 assert.equal(scanBatch([{filename:'cloudflare/edge-shield/test/../private.mjs',source}]).complete,false);
 assert.equal(scanBatch([{filename:'cloudflare/edge-shield/test-extra/runtime.mjs',source}]).complete,false);
});
