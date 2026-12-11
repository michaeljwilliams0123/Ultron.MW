import {test} from 'node:test';
import assert from 'node:assert/strict';
import {checkQuota,collectMigrations} from '../scripts/check-hatchable-table-quota.mjs';
const file='0060_admin_sandbox_admission.sql';
const migrations=collectMigrations().filter(m=>/^006[0-3]_/.test(m.filename));
const tables=Array.from({length:67},(_,i)=>({table_name:'t'+i,table_type:'BASE TABLE'})).concat([{table_name:'__hatchable_migrations',table_type:'BASE TABLE'},{table_name:'v',table_type:'VIEW'}]);
const input={tables,applied:[],migrations,limit:50};
test('reproduces production quota failure before deployment',()=>{const r=checkQuota(input);assert.equal(r.ok,false);assert.equal(r.current,67);assert.equal(r.steps[0].projected,69);assert.equal(r.projected,73);assert.equal(r.firstBlocked,file);});
test('exact cap and already existing table are admitted',()=>{assert.equal(checkQuota({...input,limit:73}).ok,true);assert.equal(checkQuota({...input,tables:[...tables,{table_name:'brain_admin_sandbox_attempts',table_type:'BASE TABLE'}],limit:73}).projected,73);});
test('applied files are not replayed',()=>assert.equal(checkQuota({...input,applied:migrations.map(m=>m.filename),limit:67}).ok,true));
test('unknown unapplied migration fails closed',()=>assert.throws(()=>checkQuota({...input,migrations:[{filename:'0064_unknown.sql',sql:'SELECT 1;'}]}),/unreviewed/));
test('changed reviewed SQL fails closed',()=>assert.throws(()=>checkQuota({...input,migrations:[{filename:file,sql:migrations[0].sql+' CREATE TABLE third(id int);'}]}),/manifest/));
test('invalid or duplicate catalog fails closed',()=>{assert.throws(()=>checkQuota({...input,tables:[]}));assert.throws(()=>checkQuota({...input,tables:[...tables,tables[0]]}));});
test('unknown applied migration and view collisions fail closed',()=>{assert.throws(()=>checkQuota({...input,applied:['0064_unknown.sql']}));assert.throws(()=>checkQuota({...input,tables:[...tables,{table_name:'brain_admin_sandbox_attempts',table_type:'VIEW'}]}));});

import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
const cli=fileURLToPath(new URL('../scripts/check-hatchable-table-quota.mjs',import.meta.url));
function runSnapshot(overrides={}){
 const dir=mkdtempSync(join(tmpdir(),'quota-test-'));
 try{
  const snapshot={observedAt:new Date().toISOString(),tables,applied:collectMigrations().filter(m=>!/^006[0-3]_/.test(m.filename)).map(m=>m.filename),limit:73,...overrides};
  const file=join(dir,'snapshot.json');writeFileSync(file,JSON.stringify(snapshot));
  return spawnSync(process.execPath,[cli,file],{encoding:'utf8'});
 }finally{rmSync(dir,{recursive:true,force:true});}
}
import {fileURLToPath} from 'node:url';
const entitlement=()=>({projectId:'proj_A6GCXRSKizko',limit:73,observedAt:new Date().toISOString(),source:'provider-support',reference:'test-fixture-only',maxIncrementalPaidCents:0});
test('CLI refuses an otherwise passing count without provider entitlement evidence',()=>assert.equal(runSnapshot().status,2));
test('CLI preserves historical quota blocks without claiming current entitlement',()=>assert.equal(runSnapshot({limit:50}).status,1));
test('CLI requires matching fresh project-bound zero-cost entitlement for a positive result',()=>{
 assert.equal(runSnapshot({entitlement:entitlement()}).status,0);
 for(const change of [{projectId:'wrong'},{limit:74},{observedAt:'2020-01-01T00:00:00Z'},{maxIncrementalPaidCents:1},{source:'operator-guess'},{reference:''}]){
  assert.equal(runSnapshot({entitlement:{...entitlement(),...change}}).status,2,JSON.stringify(change));
 }
});
