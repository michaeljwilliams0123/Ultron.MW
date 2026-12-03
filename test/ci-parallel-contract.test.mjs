import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const workflow=readFileSync(new URL('../.github/workflows/verify.yml',import.meta.url),'utf8');
const script=readFileSync(new URL('../scripts/verify.mjs',import.meta.url),'utf8');
const jobs=Object.fromEntries([...workflow.matchAll(/^  ([a-z-]+):\n([\s\S]*?)(?=^  [a-z-]+:\n|(?![\s\S]))/gm)].map(m=>[m[1],m[2]]));
test('both regression jobs use exact same head and complementary deterministic shards',()=>{
 for(const [name,n] of [['regression-a',1],['regression-b',2]]){
  assert.ok(jobs[name],name);
  assert.match(jobs[name],/ref: \$\{\{ github\.event\.pull_request\.head\.sha \|\| github\.sha \}\}/);
  assert.match(jobs[name],new RegExp('node scripts/verify\\.mjs --shard='+n+'/2'));
  assert.match(jobs[name],/npm ci --ignore-scripts --no-audit --no-fund/);
  assert.doesNotMatch(jobs[name],/continue-on-error|id-token: write/);
 }
 assert.match(script,/selectVerifyShard\(allTests, shard\)/);
 assert.match(script,/requiredScriptTests/);
});
test('required test aggregate cannot succeed for failed, skipped or missing work',()=>{
 assert.match(jobs.test,/needs: \[source-preflight, regression-a, regression-b, integration\]/);
 assert.match(jobs.test,/if: \$\{\{ always\(\) \}\}/);
 for(const id of ['source-preflight','regression-a','regression-b','integration']){
  assert.match(jobs.test,new RegExp("needs\\."+id+"\\.result"));
 }
 assert.match(jobs.test,/\[ "\$SOURCE_PREFLIGHT" = success \] && \[ "\$REGRESSION_A" = success \] && \[ "\$REGRESSION_B" = success \] && \[ "\$INTEGRATION" = success \]/);
 assert.match(jobs['attested-receipt'],/needs: test/);
 assert.match(jobs['attested-receipt'],/needs\.test\.result == 'success'/);
});
test('exact-head source scans run once before regression or integration installs',()=>{
 const p=jobs['source-preflight'];
 assert.ok(p);
 assert.match(p,/ref: \$\{\{ github\.event\.pull_request\.head\.sha \|\| github\.sha \}\}/);
 assert.match(p,/persist-credentials: false/);
 for(const command of ['node scripts/check-runtime-parity.mjs','node scripts/audit-secret-isolation.mjs','node scripts/check-workflow-references.mjs','bash scripts/lint-workflows.sh']){
  assert.ok(p.includes(command),command);
  assert.equal(workflow.split(command).length,2,command);
 }
 assert.doesNotMatch(p,/continue-on-error|id-token: write/);
 assert.match(p,/npm ci --ignore-scripts --no-audit --no-fund[\s\S]*node scripts\/verify-audited-lockfile\.mjs/);
 for(const mode of ['omit=dev','include=dev']){
  const command='npm audit --'+mode+' --audit-level=high';
  assert.ok(p.includes(command),command);
  assert.equal(workflow.split(command).length,2,command);
 }
 for(const name of ['regression-a','regression-b','integration']){
  assert.match(jobs[name],/needs: source-preflight/);
  assert.doesNotMatch(jobs[name],/continue-on-error|if:.*always\(\)/);
 }
});
test('integration preserves original acceptance, audits, and smoke commands',()=>{
 const s=jobs.integration;
 assert.ok(s);
 for(const command of ['node scripts/verify-audited-lockfile.mjs','npm run verify:fast','node --test --test-concurrency=1','npm test --prefix integrations/composio','node integrations/composio/verify-live-primary.mjs --dry-run'])assert.ok(s.includes(command),command);
 assert.match(s,/postgres:16-alpine/);
 assert.doesNotMatch(s,/continue-on-error|id-token: write/);
});

import { mkdtempSync, mkdirSync, copyFileSync, writeFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

test('real Verify entrypoint covers every fixture exactly once across two shards',()=>{
 const root=mkdtempSync(join(tmpdir(),'ultron-verify-contract-'));
 try {
  for(const dir of ['src','docs','scripts','test','test/nested','observed'])mkdirSync(join(root,dir),{recursive:true});
  for(const file of ['verify.mjs','verify-sharding.mjs'])
   copyFileSync(new URL('../scripts/'+file,import.meta.url),join(root,'scripts',file));
  writeFileSync(join(root,'src','git-hubs.mjs'),"export async function verifyGitHubs(){return {accepted:1,indexSha256:'fixture'};}\n");
  const cases=[['test/a.test.mjs','a'],['test/b.test.mjs','b'],['test/nested/c.test.mjs','c'],['scripts/verify-secondary-admin.test.mjs','secondary-admin']];
  for(const [file,name] of cases){
   writeFileSync(join(root,file),"import test from 'node:test'; import {writeFileSync} from 'node:fs'; import {join} from 'node:path'; test('"+name+"',()=>writeFileSync(join(process.cwd(),'observed','"+name+"'),'1',{flag:'wx'}));\n");
  }
  function invoke(args,expectSuccess=true){
   rmSync(join(root,'observed'),{recursive:true,force:true});
   mkdirSync(join(root,'observed'));
   // The fixture needs only synthetic shard settings; never inherit host secrets.
   const env={VERIFY_SHARD_INDEX:'1',VERIFY_SHARD_TOTAL:'2'};
   const result=spawnSync(process.execPath,['scripts/verify.mjs',...args],{
    cwd:root,encoding:'utf8',timeout:30000,
    env
   });
   assert.equal(result.error,undefined);
   if(expectSuccess)assert.equal(result.status,0,result.stdout+'\n'+result.stderr);
   else assert.notEqual(result.status,0);
   return readdirSync(join(root,'observed')).sort();
  }
  const full=invoke([]);
  assert.deepEqual(full,['a','b','c','secondary-admin']);
  const first=invoke(['--shard=1/2']);
  const second=invoke(['--shard=2/2']);
  assert.equal(first.length,2);
  assert.equal(second.length,2);
  assert.deepEqual([...first,...second].sort(),full);
  assert.deepEqual(invoke(['--shard=1/3'],false),[]);
  assert.deepEqual(invoke(['--shard=1/2','--shard=2/2'],false),[]);
 } finally {rmSync(root,{recursive:true,force:true});}
});
