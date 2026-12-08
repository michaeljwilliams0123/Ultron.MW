// THROWAWAY scratch-only prototype; not a deployment migration.
// Source-pinned domains, no production database connection or row data.
import {PGlite} from '@electric-sql/pglite';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
const db=new PGlite();
const dir=new URL('../cloud/hatchable/migrations/',import.meta.url);
const source=(p)=>readFileSync(new URL('../cloud/hatchable/'+p,import.meta.url),'utf8');
const count=async()=> (await db.query("SELECT count(*)::int n FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE'")).rows[0].n;
const q=(n)=>'"'+n.replaceAll('"','""')+'"';
const domains=[
 {kind:'c06',table:'c06_live_receipts',key:'task_key',seq:'prototype_c06_id',sql:source('api/brain/c06-live-canary.js').match(/const INSERT=`([\s\S]+?)`;/)[1]},
 {kind:'governance',table:'governance_acceptance_receipts',key:'receipt_key',seq:'prototype_governance_id',sql:source('lib/governance-acceptance.js').match(/const INSERT=`([\s\S]+?)`;/)[1]},
 {kind:'oracle',table:'brain_readback_oracle_events',key:'attempt_id',sql:source('lib/readback-oracle-reporter.js').match(/`(INSERT INTO brain_readback_oracle_events[\s\S]+?)`/)[1]}];
const fixture=(d,n)=>d.kind==='c06'?['c06-prototype-'+n,1,'michaeljwilliams0123',41775191071,'e2dda037f6d0512abf66d5a9666f98c1d62f2f92',13295973797,'sha256:'+'a'.repeat(64),'verified',0,'independent-github-run-and-artifact-metadata']:d.kind==='governance'?['gov:prototype-'+n,'b'.repeat(64),'positive-cost','a'.repeat(40),'test.local',1,1,1,null,null,null,null,'positive-cost-denied','{}']:['attempt-'+n,'c'.repeat(64),'observed-only',JSON.stringify({attemptId:'attempt-'+n,evidenceDigest:'c'.repeat(64),status:'observed-only'})];
const snapshots=async()=>Object.fromEntries(await Promise.all(domains.map(async d=>[d.kind,(await db.query('SELECT to_jsonb(t) AS row FROM '+q(d.table)+' t ORDER BY '+q(d.key))).rows])));
const checks=[]; const c06=domains[0]; const originalC06=c06.sql; c06.sql=c06.sql.replace('c.version='+String.fromCharCode(36)+'2','c.version='+String.fromCharCode(36)+'2::integer');
try{
 const files=readdirSync(dir).filter(f=>f.endsWith('.sql')).sort();
 const applied=files.filter(f=>f<'0060'),pending=files.filter(f=>f>='0060');
 for(const f of applied)await db.exec(readFileSync(new URL(f,dir),'utf8'));
 assert.equal(await count(),67); await assert.rejects(db.query(originalC06,fixture(c06,'000')),e=>e.code==='42P08');checks.push('native C06 parameter inference requires explicit integer cast in scratch');
 for(const d of domains){assert.equal((await db.query(d.sql,fixture(d,'001'))).rows.length,1);if(d.seq)await db.query("SELECT nextval(pg_get_serial_sequence($1,'id'))",[d.table]);}
 const original=await snapshots();
 const allCols=new Map(), definitions=[];
 for(const d of domains){
  d.cols=(await db.query("SELECT attname AS name,format_type(atttypid,atttypmod) AS type,attnotnull AS required FROM pg_attribute WHERE attrelid=$1::regclass AND attnum>0 AND NOT attisdropped ORDER BY attnum",[d.table])).rows;
  const deps=(await db.query("SELECT count(*)::int n FROM pg_constraint WHERE contype='f' AND (conrelid=$1::regclass OR confrelid=$1::regclass)",[d.table])).rows[0].n;
  assert.equal(deps,0,'unexpected FK dependency: '+d.table);
  const cs=(await db.query("SELECT conname,contype,pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conrelid=$1::regclass ORDER BY conname",[d.table])).rows;
  for(const c of cs){if(c.contype==='n')continue;assert.ok(['c','p','u'].includes(c.contype));if(c.contype==='c'){assert.ok(c.def.startsWith('CHECK ('));definitions.push("CHECK (kind <> '"+d.kind+"' OR ("+c.def.slice(7,-1)+"))");}else {assert.match(c.def,/^(PRIMARY KEY|UNIQUE) \([a-z_]+\)$/);const col=c.def.match(/\(([a-z_]+)\)/)[1];definitions.push('UNIQUE(kind,'+q(col)+')');}}
  for(const c of d.cols){if(allCols.has(c.name))assert.equal(allCols.get(c.name),c.type);allCols.set(c.name,c.type);if(c.required)definitions.push("CHECK (kind <> '"+d.kind+"' OR "+q(c.name)+" IS NOT NULL)");}
  if(d.seq){const seq=(await db.query("SELECT pg_get_serial_sequence($1,'id') seq",[d.table])).rows[0].seq;assert.match(seq,/^public\.[a-z0-9_]+$/);const state=(await db.query('SELECT last_value::text,is_called FROM '+seq)).rows[0];await db.exec('CREATE SEQUENCE '+q(d.seq));await db.query('SELECT setval($1::regclass,$2::bigint,$3)',[d.seq,state.last_value,state.is_called]);}
 }
 for(const d of domains)for(const name of allCols.keys())if(!d.cols.some(c=>c.name===name))definitions.push("CHECK (kind <> '"+d.kind+"' OR "+q(name)+" IS NULL)");
 for(const d of domains)definitions.push('UNIQUE('+q(d.key)+')');
 await db.exec("CREATE TABLE prototype_evidence_hub(kind text NOT NULL CHECK(kind IN ('c06','governance','oracle')),"+[...allCols].map(([n,t])=>q(n)+' '+t).join(',')+','+[...new Set(definitions)].join(',')+")");
 const during=await count();assert.equal(during,68);
 for(const d of domains){const cols=d.cols.map(c=>q(c.name)).join(',');await db.exec("INSERT INTO prototype_evidence_hub(kind,"+cols+") SELECT '"+d.kind+"',"+cols+" FROM "+q(d.table));await db.exec("DROP TABLE "+q(d.table)+"; CREATE VIEW "+q(d.table)+" AS SELECT "+cols+" FROM prototype_evidence_hub WHERE kind='"+d.kind+"' WITH LOCAL CHECK OPTION");}
 await db.exec("CREATE FUNCTION prototype_receipt_immutable() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'receipt-immutable'; END $$; CREATE TRIGGER prototype_receipt_immutable_guard BEFORE UPDATE OR DELETE ON prototype_evidence_hub FOR EACH ROW EXECUTE FUNCTION prototype_receipt_immutable();");

 await db.exec(`
 CREATE FUNCTION prototype_receipt_defaults() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NEW.kind IS NULL THEN
  IF num_nonnulls(NEW.task_key,NEW.receipt_key,NEW.attempt_id)<>1 THEN RAISE EXCEPTION 'ambiguous-domain'; END IF;
  IF NEW.task_key IS NOT NULL THEN NEW.kind:='c06';
  ELSIF NEW.receipt_key IS NOT NULL THEN NEW.kind:='governance';
  ELSE NEW.kind:='oracle'; END IF;
 END IF;
 IF NEW.kind='c06' THEN NEW.id:=coalesce(NEW.id,nextval('prototype_c06_id'));NEW.created_at:=coalesce(NEW.created_at,now());
 ELSIF NEW.kind='governance' THEN NEW.id:=coalesce(NEW.id,nextval('prototype_governance_id'));NEW.created_at:=coalesce(NEW.created_at,now());NEW.provider_writes:=coalesce(NEW.provider_writes,0);
 ELSIF NEW.kind='oracle' THEN NEW.recorded_at:=coalesce(NEW.recorded_at,now()); END IF;
 RETURN NEW; END $$;
 CREATE TRIGGER prototype_receipt_defaults_guard BEFORE INSERT ON prototype_evidence_hub FOR EACH ROW EXECUTE FUNCTION prototype_receipt_defaults();
 `);
 assert.equal(await count(),65);
 assert.deepEqual(await snapshots(),original);checks.push('history preserved');
 for(const d of domains){
  const args=fixture(d,'002');const inserted=await db.query(d.sql,args);
  assert.equal(inserted.rows.length,1);
  assert.equal((await db.query(d.sql,args)).rows.length,0);checks.push(d.kind+' legacy writer and targeted dedup through view');
  if(d.kind==='c06'){assert.ok(Number(inserted.rows[0].id)>2);const bad=fixture(d,'003');bad[8]=1;await assert.rejects(db.query(d.sql,bad),e=>e.code==='23514');const stale=fixture(d,'004');stale[1]=999;assert.equal((await db.query(d.sql,stale)).rows.length,0);checks.push('C06 quota and stop fence retained');}
  if(d.kind==='oracle'){const bad=fixture(d,'003');bad[3]=JSON.stringify({attemptId:'different',evidenceDigest:bad[1],status:bad[2]});await assert.rejects(db.query(d.sql,bad),e=>e.code==='23514');checks.push('oracle identity consistency retained');}
 }
 for(const d of domains)assert.equal((await db.query('SELECT count(*)::int n FROM '+q(d.table))).rows[0].n,2);
 await assert.rejects(db.exec("UPDATE governance_acceptance_receipts SET provider_writes=1"),/receipt-immutable/);checks.push('legacy receipt update denied');
 await assert.rejects(db.exec("DELETE FROM brain_readback_oracle_events"),/receipt-immutable/);checks.push('legacy receipt delete denied');
 await assert.rejects(db.exec("INSERT INTO prototype_evidence_hub(task_key,receipt_key) VALUES('c06-prototype-bad','gov:prototype-bad')"),/ambiguous-domain/);checks.push('ambiguous namespace denied');
 const steps=[];for(const f of pending){await db.exec(readFileSync(new URL(f,dir),'utf8'));steps.push({file:f,tables:await count()});}
 assert.equal(await count(),71);
 console.log(JSON.stringify({scope:'scratch compatibility experiment',checks,pre0060:65,transient:during,steps,final:71,quotaSafe:false,productionAccepted:false}));
}catch(e){console.error(JSON.stringify({error:e.message,code:e.code,query:e.query,checks}));process.exitCode=1}finally{await db.close()}
