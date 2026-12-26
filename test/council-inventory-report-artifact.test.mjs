import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const SCRIPT=fileURLToPath(new URL('../scripts/council-debate.mjs',import.meta.url));
const HEAD='a'.repeat(40),BASE='b'.repeat(40);
const file=(filename,patch='@@ -1 +1 @@\n+change')=>({filename,status:'modified',patch,additions:1,deletions:0});
function artifact(payload){
 const cwd=mkdtempSync(join(tmpdir(),'council-inventory-report-'));
 try{
  const fixture=join(cwd,'files.json');
  writeFileSync(fixture,JSON.stringify({sourceSha:HEAD,baseSha:BASE,prNumber:675,...payload}));
  // Isolated env: no provider credentials, no trusted CI => inference stays disabled.
  const job=spawnSync(process.execPath,[SCRIPT],{cwd,encoding:'utf8',env:{
   TITLE:'Bounded inventory report',BODY:'Review exact-head files.',ITEM_NUMBER:'675',IS_PR:'true',
   TARGET_SOURCE_SHA:HEAD,COUNCIL_PR_FILES_FILE:fixture,
  }});
  assert.equal(job.status,0,job.stderr||job.stdout);
  return {critique:readFileSync(join(cwd,'CRITIQUE_MATRIX.md'),'utf8'),
   report:readFileSync(join(cwd,'FINAL_SYNTHESIS.md'),'utf8')};
 }finally{rmSync(cwd,{recursive:true,force:true});}
}
test('artifact preserves changed tests and categories beyond the 20 excerpt cap',()=>{
 const files=Array.from({length:21},(_,i)=>file('src/module-'+i+'.mjs',Array(65).fill('+ long bulk change').join('\n')));
 files.push(file('test/later-boundary.test.mjs'),file('cloud/hatchable/migrations/777.sql'));
 const {critique,report}=artifact({complete:true,inventoryComplete:true,files});
 assert.match(critique,/23\/23 supplied paths visible/);
 assert.match(critique,/upstream inventory complete/);
 assert.match(critique,/Suggested test targets: test\/later-boundary.test.mjs/);
 assert.match(critique,/Observed file categories: [^\n]*database/);
 assert.match(critique,/patch coverage partial/);
 assert.match(report,/Patch coverage:\*\* partial \(prompt diff excerpt; not test coverage\)/);
});
test('artifact treats blocked and partial paths as unobserved, with escaped display',()=>{
 const {critique,report}=artifact({complete:false,inventoryComplete:false,files:[
  file('src/\x60\x3cimg>.mjs'),file('test/confidential.test.mjs'),file('docs/overview.md')
 ]});
 assert.match(critique,/2\/3 supplied paths visible/);
 assert.match(critique,/upstream inventory partial\/unverified/);
 assert.match(critique,/test inventory incomplete/i);
 assert.match(critique,/src\/&#96;&#60;img&#62;.mjs/);
 for(const text of [critique,report])assert.doesNotMatch(text,/confidential\.test|<img>/);
});
test('complete visible inventory may report no changed test path despite partial excerpts',()=>{
 const {critique}=artifact({complete:false,inventoryComplete:true,files:[file('src/data.mjs','')]});
 assert.match(critique,/No changed test path in the complete visible inventory/);
 assert.match(critique,/patch coverage partial/);
});

test('artifact does not claim no changes when a non-JavaScript test path is visible',()=>{
 const {critique}=artifact({complete:true,inventoryComplete:true,files:[file('tests/test-runtime.py')]});
 assert.match(critique,/Suggested test targets: tests\/test-runtime.py/);
 assert.doesNotMatch(critique,/No changed test path/);
});
