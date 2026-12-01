import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const workflow=readFileSync(new URL('../.github/workflows/verify.yml',import.meta.url),'utf8');
const script=readFileSync(new URL('../scripts/verify.mjs',import.meta.url),'utf8');
const jobs=Object.fromEntries([...workflow.matchAll(/^  ([a-z-]+):\n([\s\S]*?)(?=^  [a-z-]+:\n|(?![\s\S]))/gm)].map(m=>[m[1],m[2]]));
test('both regression jobs use exact same head and complementary native Node shards',()=>{
 for(const [name,n] of [['regression-a',1],['regression-b',2]]){
  assert.ok(jobs[name],name);
  assert.match(jobs[name],/ref: \$\{\{ github\.event\.pull_request\.head\.sha \|\| github\.sha \}\}/);
  assert.match(jobs[name],new RegExp('node scripts/verify\\.mjs --shard='+n+'/2'));
  assert.match(jobs[name],/npm ci --ignore-scripts --no-audit --no-fund/);
  assert.doesNotMatch(jobs[name],/continue-on-error|id-token: write/);
 }
 assert.match(script,/--test-shard=/);
 assert.match(script,/requiredScriptTests/);
});
test('required test aggregate cannot succeed for failed, skipped or missing work',()=>{
 assert.match(jobs.test,/needs: \[regression-a, regression-b, integration\]/);
 assert.match(jobs.test,/if: \$\{\{ always\(\) \}\}/);
 for(const id of ['regression-a','regression-b','integration']){
  assert.match(jobs.test,new RegExp("needs\\."+id+"\\.result"));
 }
 assert.match(jobs.test,/\[ "\$REGRESSION_A" = success \] && \[ "\$REGRESSION_B" = success \] && \[ "\$INTEGRATION" = success \]/);
 assert.match(jobs['attested-receipt'],/needs: test/);
 assert.match(jobs['attested-receipt'],/needs\.test\.result == 'success'/);
});
test('integration preserves original acceptance, audits, and smoke commands',()=>{
 const s=jobs.integration;
 assert.ok(s);
 for(const command of ['node scripts/check-runtime-parity.mjs','node scripts/audit-secret-isolation.mjs','node scripts/check-workflow-references.mjs','node scripts/verify-audited-lockfile.mjs','npm audit --omit=dev --audit-level=high','npm audit --include=dev --audit-level=high','bash scripts/lint-workflows.sh','npm run verify:fast','node --test --test-concurrency=1','npm test --prefix integrations/composio','node integrations/composio/verify-live-primary.mjs --dry-run'])assert.ok(s.includes(command),command);
 assert.match(s,/postgres:16-alpine/);
 assert.doesNotMatch(s,/continue-on-error|id-token: write/);
});
