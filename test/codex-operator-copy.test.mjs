import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
test('both operator surfaces distinguish historical enrollment from live account proof',()=>{
 for(const p of ['docs/app.js','cloud/hatchable/public/app.js']){
  const s=read(p);
  assert.match(s,/Historical Work enrollment · current account authentication and event delivery unverified/);
  assert.match(s,/\(historical enrollment\)/);
 }
 for(const p of ['docs/index.html','cloud/hatchable/public/workspace.html']){
  const s=read(p);
  assert.match(s,/GitHub records the request, not executor authentication/);
  assert.match(s,/Bare GitHub PR mentions do not dispatch/);
 }
});
