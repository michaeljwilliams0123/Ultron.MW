// THROWAWAY prototype. No production connection, no credentials.
import {PGlite} from '@electric-sql/pglite';
import {readdirSync,readFileSync} from 'node:fs';
const db=new PGlite();
const dir='cloud/hatchable/migrations';
const files=readdirSync(dir).filter(f=>f.endsWith('.sql')).sort();
const catalog=async()=> (await db.query("SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE'")).rows[0].n;
const results=[];
async function probe(name,fn){try{results.push({name,result:await fn()})}catch(e){results.push({name,error:e.message,code:e.code})}}
try{
 let applied=0;
 for(const f of files){
  try{await db.exec(readFileSync(dir+'/'+f,'utf8'));applied++}
  catch(e){results.push({name:'canonical migration chain',applied,failed:f,code:e.code,error:e.message});break}
  if(f.startsWith('0059_')||/^006[0-3]_/.test(f))results.push({name:f,baseTables:await catalog()})
 }
 results.push({name:'scratch migration total',applied,total:files.length});
}finally{await db.close()}
const lab=new PGlite();
try{
 await lab.exec("CREATE TABLE unified(kind text NOT NULL CHECK(kind IN ('a','b')), id text NOT NULL, state text NOT NULL CHECK(state IN ('reserved','done')), PRIMARY KEY(kind,id)); CREATE VIEW legacy_a AS SELECT id,state FROM unified WHERE kind='a' WITH LOCAL CHECK OPTION; CREATE VIEW legacy_b AS SELECT id,state FROM unified WHERE kind='b' WITH LOCAL CHECK OPTION;");
 await probe('typed shared table: same identifier in different namespaces',async()=>{await lab.exec("INSERT INTO unified VALUES ('a','same','reserved'),('b','same','done')");return (await lab.query("SELECT * FROM unified ORDER BY kind")).rows});
 await probe('typed shared table: duplicate namespace rejected',async()=>{await lab.exec("INSERT INTO unified VALUES ('a','same','done')");return 'unexpected success'});
 await probe('typed shared table: invalid state rejected',async()=>{await lab.exec("INSERT INTO unified VALUES ('a','bad','unknown')");return 'unexpected success'});
 await probe('legacy view: ordinary update scoped',async()=>{await lab.exec("UPDATE legacy_a SET state='done' WHERE id='same'");return (await lab.query("SELECT * FROM unified ORDER BY kind")).rows});
 await probe('legacy view: existing upsert shape',async()=>{await lab.exec("INSERT INTO legacy_a(id,state) VALUES ('same','done') ON CONFLICT(id) DO UPDATE SET state=excluded.state");return 'unexpected success'});
 await probe('explicit typed adapter: upsert scoped',async()=>{await lab.exec("INSERT INTO unified VALUES ('a','same','reserved') ON CONFLICT(kind,id) DO UPDATE SET state=excluded.state");return (await lab.query("SELECT * FROM unified ORDER BY kind")).rows});
 await probe('rollback retains prior state',async()=>{await lab.exec("BEGIN; UPDATE unified SET state='done' WHERE kind='a'; ROLLBACK;");return (await lab.query("SELECT * FROM unified ORDER BY kind")).rows});
}finally{await lab.close()}
console.log(JSON.stringify(results,null,2));
