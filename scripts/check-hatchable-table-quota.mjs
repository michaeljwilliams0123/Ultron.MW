// Conservative release operator guard: reviewed migration effects, not a SQL parser.
import {createHash} from 'node:crypto';
import {readFileSync,readdirSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';
const effects={
 '0059zz_omni_evidence_consolidation.sql':['e7690acb8fa170f6b656c7e22462f4ba5568ca8607edbdc69650d105d0672160'],
 '0059z_wave2_table_consolidation.sql':['0aa24ea26dafcca06a30b195ca61c5e36262913412377cef9b3ba8c8bba1a9cd'],
 '0060_admin_sandbox_admission.sql':['b0c7bafa8aae534c650a89af0002a6fb796700258fa944d4fe6ccfd40f825024','brain_admin_sandbox_attempts','brain_admin_sandbox_reconciliations'],
 '0061_council_observation_receipts.sql':['c970e50308afb699cce8c0088ef1f83a3d8997af50b7bdc895abb5bbfa6435c0','brain_council_observation_attempts','brain_council_observations'],
 '0062_admin_sandbox_executor_binding.sql':['14b9f82ca4530497937ecbce73291e6461e40e6e42057c224925648ac45ce021','brain_admin_sandbox_executor_bindings'],
 '0063_admin_sandbox_intent_tickets.sql':['1f3f52d0c9c126fd036265f731208493f500533d19db6905e49f17228d6e0e0a','brain_admin_sandbox_intent_tickets']
};
// Only the reviewed pre-0060 suffixes are admitted; arbitrary future suffixes fail closed.
const filePattern=/^(?:[0-9]{4}|0059z|0059zz)_[a-z0-9_]+\.sql$/;
const consolidationEffects={
 '0059zz_omni_evidence_consolidation.sql':{source:'brain_omni_candidate_tools',target:'brain_omni_advisory_signatures'},
 '0059z_wave2_table_consolidation.sql':{source:'hf_lab_cache',target:'hf_github_receipts'}
};
export function checkQuota({tables,applied,migrations,limit}){
 if(!Number.isSafeInteger(limit)||limit<1||!Array.isArray(tables)||!Array.isArray(applied)||!Array.isArray(migrations)||!migrations.length)throw Error('invalid-input');
 const names=new Set(), base=new Set();
 for(const row of tables){
  if(!row||typeof row.table_name!=='string'||!row.table_name||names.has(row.table_name)||!['BASE TABLE','VIEW'].includes(row.table_type))throw Error('invalid-catalog');
  names.add(row.table_name);
  if(row.table_type==='BASE TABLE'&&row.table_name!=='__hatchable_migrations')base.add(row.table_name);
 }
 if(!tables.some(row=>row.table_name==='__hatchable_migrations'&&row.table_type==='BASE TABLE'))throw Error('missing-migration-ledger');
 const files=new Set();
 for(const m of migrations){if(!m||!filePattern.test(m.filename)||typeof m.sql!=='string'||files.has(m.filename))throw Error('invalid-migrations');files.add(m.filename);}
 if(new Set(applied).size!==applied.length||applied.some(f=>!files.has(f)))throw Error('invalid-applied-ledger');
 const current=base.size, steps=[];
 let firstBlocked=null;
 for(const {filename,sql} of [...migrations].sort((a,b)=>a.filename.localeCompare(b.filename))){
  if(applied.includes(filename))continue;
  const effect=effects[filename];
  if(!effect)throw Error('unreviewed-migration:'+filename);
  const digest=createHash('sha256').update(sql.replace(/\r\n/g,'\n')).digest('hex');
  if(digest!==effect[0])throw Error('migration-manifest-mismatch:'+filename);
  const before=base.size;
  const consolidation=consolidationEffects[filename];
  if(consolidation){
   if(!base.has(consolidation.source)||!base.has(consolidation.target))throw Error('consolidation-source-or-target-missing:'+filename);
   base.delete(consolidation.source);
   names.delete(consolidation.source);
  }
  for(const name of effect.slice(1)){
   if(names.has(name)&&!base.has(name))throw Error('table-name-collision:'+name);
   base.add(name);
   names.add(name);
  }
  steps.push({filename,before,projected:base.size});
  if(base.size>limit&&!firstBlocked)firstBlocked=filename;
 }
 return {ok:base.size<=limit&&firstBlocked===null,current,projected:base.size,limit,firstBlocked,steps};
}
export function collectMigrations(){
 const dir=fileURLToPath(new URL('../cloud/hatchable/migrations/',import.meta.url));
 return readdirSync(dir).filter(f=>f.endsWith('.sql')).map(filename=>({filename,sql:readFileSync(resolve(dir,filename),'utf8')}));
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{
  if(process.argv.length!==3)throw Error('usage: node scripts/check-hatchable-table-quota.mjs SNAPSHOT.json');
  const s=JSON.parse(readFileSync(process.argv[2],'utf8'));
  const age=Date.now()-Date.parse(s.observedAt);
  if(!Number.isFinite(age)||age<0||age>300000)throw Error('catalog-snapshot-stale');
  const result=checkQuota({...s,migrations:collectMigrations()});
  // A historical cap can conservatively block; a positive result needs explicit
  // fresh provider evidence. This validates operator-recorded metadata, not a signature.
  if(result.ok){
   const e=s.entitlement, age=Date.now()-Date.parse(e?.observedAt);
   if(!e||e.projectId!=='proj_A6GCXRSKizko'||e.limit!==s.limit||
      !Number.isFinite(age)||age<0||age>300000||
      !['provider-console','provider-support'].includes(e.source)||
      typeof e.reference!=='string'||!e.reference.trim()||
      e.maxIncrementalPaidCents!==0)throw Error('provider-entitlement-unverified');
  }
  console.log(JSON.stringify({...result,entitlementStatus:result.ok?'operator-recorded-provider-evidence':'not-required-for-conservative-block'}));if(!result.ok)process.exitCode=1;
 }catch(e){console.error('Quota unverified: '+e.message);process.exitCode=2;}
}
