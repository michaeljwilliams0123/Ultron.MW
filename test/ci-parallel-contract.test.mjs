import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const workflow=readFileSync(new URL('../.github/workflows/verify.yml',import.meta.url),'utf8');
const script=readFileSync(new URL('../scripts/verify.mjs',import.meta.url),'utf8');
const jobs=Object.fromEntries([...workflow.matchAll(/^  ([a-z-]+):\n([\s\S]*?)(?=^  [a-z-]+:\n|(?![\s\S]))/gm)].map(m=>[m[1],m[2]]));
test('the required check runs source scans before a single locked install',()=>{
 const check=jobs.test;
 assert.ok(check);
 assert.doesNotMatch(check,/continue-on-error|id-token: write|npm install|--shard/);
 assert.match(check,/persist-credentials: false/);
 const install='npm ci --ignore-scripts --no-audit --no-fund';
 assert.equal(check.split(install).length,2);
 for(const command of ['node scripts/check-runtime-parity.mjs','node scripts/check-cloudflare-parity.mjs',
   'node scripts/audit-secret-isolation.mjs','node scripts/check-workflow-references.mjs','bash scripts/lint-workflows.sh']){
  assert.equal(check.split(command).length,2,command);
  assert.ok(check.indexOf(command)<check.indexOf(install),command);
 }
 for(const command of ['node scripts/verify-audited-lockfile.mjs','npm audit --include=dev --audit-level=high',
   'npm run verify:fast','test/ultron-core.test.mjs','test/gitlab-mirror.test.mjs']){
  assert.ok(check.includes(command),command);
 }
 assert.match(check,/cache: npm/);
 assert.match(jobs['attested-receipt'],/needs: test/);
 assert.match(jobs['attested-receipt'],/needs\.test\.result == 'success'/);
});
test('expensive integration and all regressions require explicit thorough dispatch on main',()=>{
 assert.match(workflow,/thorough:\n(?:.*\n)*?\s+type: boolean\n\s+default: false/);
 const gate="github.event_name == 'workflow_dispatch' && github.ref == 'refs/heads/main' && inputs.thorough";
 assert.ok(jobs.test.includes(gate+" && 'postgres:16-alpine' || ''"));
 const steps=jobs.test.split('\n      - name: ');
 for(const command of ['node scripts/verify.mjs','node --test --test-concurrency=1',
   'npm test --prefix integrations/composio','node integrations/composio/verify-live-primary.mjs --dry-run']){
  const step=steps.find(body=>body.includes(command));
  assert.ok(step?.includes('if: '+gate),command);
 }
 assert.match(script,/selectVerifyShard\(allTests, shard\)/);
 assert.match(script,/requiredScriptTests/);
});
test('only main push builds the attested Worker bundle',()=>{
 const steps=jobs['attested-receipt'].split('\n      - name: ');
 for(const command of ['npm ci --prefix cloudflare/edge-shield','wrangler versions upload --dry-run']){
  const step=steps.find(body=>body.includes(command));
  assert.ok(step?.includes("if: github.event_name == 'push' && github.ref == 'refs/heads/main'"),command);
 }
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
