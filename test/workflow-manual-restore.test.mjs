import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,readFileSync} from 'node:fs';

const root=new URL('../.github/',import.meta.url);
test('redundant diagnostics and the public-only loop are archived outside Actions',()=>{
 for(const file of ['composio-v3.yml','secret-isolation.yml','contract-validation.yml','universal-loop.yml']){
  assert.equal(existsSync(new URL('workflows/'+file,root)),false,file);
  assert.equal(existsSync(new URL('workflows-archive/'+file,root)),true,file);
 }
});
test('Verify retains credential isolation and on-demand SDK checks',()=>{
 const y=readFileSync(new URL('workflows/verify.yml',root),'utf8');
 assert.match(y,/node scripts\/audit-secret-isolation\.mjs/);
 assert.match(y,/inputs\.thorough[\s\S]*npm test --prefix integrations\/composio/);
 assert.match(y,/node integrations\/composio\/verify-live-primary\.mjs --dry-run/);
});
