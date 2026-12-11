import {test} from 'node:test';
import assert from 'node:assert/strict';
import {checkQuota,collectMigrations} from '../scripts/check-hatchable-table-quota.mjs';
const file='0060_admin_sandbox_admission.sql';
const migrations=collectMigrations().filter(m=>/^006[0-3]_/.test(m.filename));
const tables=Array.from({length:67},(_,i)=>({table_name:'t'+i,table_type:'BASE TABLE'})).concat([{table_name:'__hatchable_migrations',table_type:'BASE TABLE'},{table_name:'v',table_type:'VIEW'}]);
const input={tables,applied:[],migrations,limit:50};
const omniName='0059zz_omni_evidence_consolidation.sql';
const omni=collectMigrations().find(m=>m.filename===omniName);
assert.ok(omni,'reviewed Omni migration must exist');
const wave2Name='0059z_wave2_table_consolidation.sql';
const wave2=collectMigrations().find(m=>m.filename===wave2Name);
assert.ok(wave2,'reviewed Wave 2 migration must exist');
const preWave2Tables=tables.map(row=>({...row,table_name:row.table_name==='t0'?'hf_lab_cache':row.table_name==='t1'?'hf_github_receipts':row.table_name}));
const wave2Input={tables:preWave2Tables,applied:[],migrations:[wave2,...migrations],limit:50};
const preOmniTables=preWave2Tables.map(row=>({...row,table_name:row.table_name==='t2'?'brain_omni_candidate_tools':row.table_name==='t3'?'brain_omni_advisory_signatures':row.table_name}));
test('two reviewed pre-0060 slices project 67 -> 66 -> 65 -> 71 without allowing the historical 50 cap',()=>{
 const i={tables:preOmniTables,applied:[],migrations:[wave2,omni,...migrations],limit:50};
 const r=checkQuota(i);assert.equal(r.ok,false);assert.equal(r.steps[0].projected,66);assert.equal(r.steps[1].projected,65);assert.equal(r.projected,71);
 assert.throws(()=>checkQuota({...i,tables:preOmniTables.filter(t=>t.table_name!=='brain_omni_candidate_tools')}),/consolidation-source-or-target-missing/);
 assert.throws(()=>checkQuota({...i,migrations:[wave2,{...omni,sql:omni.sql+' SELECT 1;'},...migrations]}),/manifest/);
});
test('reviewed pre-0060 reduction is counted before pending additions',()=>{const r=checkQuota(wave2Input);assert.equal(r.current,67);assert.equal(r.steps[0].before,67);assert.equal(r.steps[0].projected,66);assert.equal(r.projected,72);assert.equal(r.firstBlocked,wave2Name);assert.equal(r.ok,false);});
test('Wave 2 requires an actual source and destination base table and exact migration digest',()=>{
 for(const name of ['hf_lab_cache','hf_github_receipts']){
  assert.throws(()=>checkQuota({...wave2Input,tables:preWave2Tables.filter(t=>t.table_name!==name)}),/consolidation-source-or-target-missing/);
  assert.throws(()=>checkQuota({...wave2Input,tables:preWave2Tables.map(t=>t.table_name===name?{...t,table_type:'VIEW'}:t)}),/consolidation-source-or-target-missing/);
 }
 assert.throws(()=>checkQuota({...wave2Input,migrations:[{...wave2,sql:wave2.sql+' SELECT 1;'},...migrations]}),/manifest/);
});
test('already applied consolidation is not counted twice',()=>{const r=checkQuota({...wave2Input,tables:preWave2Tables.filter(t=>t.table_name!=='hf_lab_cache'),applied:[wave2Name],limit:72});assert.equal(r.current,66);assert.equal(r.projected,72);assert.equal(r.ok,true);});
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
  const snapshot={observedAt:new Date().toISOString(),tables:preOmniTables,applied:collectMigrations().filter(m=>m.filename!==wave2Name&&m.filename!==omniName&&!/^006[0-3]_/.test(m.filename)).map(m=>m.filename),limit:71,...overrides};
  const file=join(dir,'snapshot.json');writeFileSync(file,JSON.stringify(snapshot));
  return spawnSync(process.execPath,[cli,file],{encoding:'utf8'});
 }finally{rmSync(dir,{recursive:true,force:true});}
}
import {fileURLToPath} from 'node:url';
const entitlement=()=>({projectId:'proj_A6GCXRSKizko',limit:71,observedAt:new Date().toISOString(),source:'provider-support',reference:'test-fixture-only',maxIncrementalPaidCents:0});
test('CLI refuses an otherwise passing count without provider entitlement evidence',()=>assert.equal(runSnapshot().status,2));
test('CLI preserves historical quota blocks without claiming current entitlement',()=>assert.equal(runSnapshot({limit:50}).status,1));
test('CLI requires matching fresh project-bound zero-cost entitlement for a positive result',()=>{
 assert.equal(runSnapshot({entitlement:entitlement()}).status,0);
 for(const change of [{projectId:'wrong'},{limit:74},{observedAt:'2020-01-01T00:00:00Z'},{maxIncrementalPaidCents:1},{source:'operator-guess'},{reference:''}]){
  assert.equal(runSnapshot({entitlement:{...entitlement(),...change}}).status,2,JSON.stringify(change));
 }
});
