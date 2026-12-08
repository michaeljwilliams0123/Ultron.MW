// Offline dependency inventory. Never connects to production or authorizes retirement.
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
export async function inventory(db) {
 const query=async(sql)=>(await db.query(sql)).rows;
 const tables=await query("SELECT c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN ('r','p') ORDER BY c.relname");
 const constraints=await query("SELECT c.relname AS name,k.conname AS constraint,k.contype AS type,pg_get_constraintdef(k.oid) AS definition, f.relname AS referenced FROM pg_constraint k JOIN pg_class c ON c.oid=k.conrelid JOIN pg_namespace n ON n.oid=c.relnamespace LEFT JOIN pg_class f ON f.oid=k.confrelid WHERE n.nspname='public' ORDER BY c.relname,k.conname");
 const triggers=await query("SELECT c.relname AS name,t.tgname AS trigger FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND NOT t.tgisinternal ORDER BY c.relname,t.tgname");
 const indexes=await query("SELECT tablename AS name,indexname AS index FROM pg_indexes WHERE schemaname='public' ORDER BY tablename,indexname");
 const views=await query("SELECT DISTINCT c.relname AS name,v.relname AS view FROM pg_depend d JOIN pg_rewrite r ON r.oid=d.objid JOIN pg_class v ON v.oid=r.ev_class JOIN pg_class c ON c.oid=d.refobjid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE d.classid='pg_rewrite'::regclass AND d.refclassid='pg_class'::regclass AND n.nspname='public' AND v.relkind IN ('v','m') AND c.oid<>v.oid ORDER BY c.relname,v.relname");
 return tables.map(({name})=>({name,constraints:constraints.filter(x=>x.name===name),incoming:constraints.filter(x=>x.type==='f'&&x.referenced===name),outgoing:constraints.filter(x=>x.type==='f'&&x.name===name),triggers:triggers.filter(x=>x.name===name).map(x=>x.trigger),indexes:indexes.filter(x=>x.name===name).map(x=>x.index),views:views.filter(x=>x.name===name).map(x=>x.view)}));
}
export function assessRetirement(table,evidence){
 const fields=['incoming','outgoing','constraints','indexes','triggers','views'];
 const reasons=[];
 if(!table?.name||fields.some(f=>!Array.isArray(table[f]))||!Array.isArray(evidence?.references)||!Number.isSafeInteger(evidence?.rows)||evidence.rows<0) reasons.push('incomplete-evidence');
 else {
  for(const f of fields)if(table[f].length)reasons.push(f);
  if(evidence.rows!==0)reasons.push('populated');
  if(evidence.references.length)reasons.push('runtime-references');
 }
 return {eligible:reasons.length===0,authorized:false,reasons};
}
async function main(){
 const {PGlite}=await import('@electric-sql/pglite');
 const db=new PGlite();
 const dir=fileURLToPath(new URL('../cloud/hatchable/migrations/',import.meta.url));
 try {
  const files=readdirSync(dir).filter(f=>f.endsWith('.sql')).sort();
  for(const f of files)await db.exec(readFileSync(resolve(dir,f),'utf8'));
  const tables=await inventory(db);
  console.log(JSON.stringify({schema:'ultron.offline-consolidation-inventory.v1',productionVerified:false,applied:files.length,tableCount:tables.length,tables},null,2));
 }finally{await db.close()}
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))await main();
