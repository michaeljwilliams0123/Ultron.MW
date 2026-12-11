// THROWAWAY PROTOTYPE: local scratch only, never connected to cloud data.
import {readFileSync,readdirSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {PGlite} from '@electric-sql/pglite';
import assert from 'node:assert/strict';
const root=new URL('../../../cloud/hatchable/migrations/',import.meta.url);
const files=readdirSync(root).filter(n=>n.endsWith('.sql')).sort();
const pg=new PGlite(), sqlite=new DatabaseSync(':memory:');
const result={migrations:files.length,postgresApplied:0,sqliteApplied:0};
try{
 for(const name of files){
  try{await pg.exec(readFileSync(new URL(name,root),'utf8'));result.postgresApplied++;}
  catch(e){result.postgresFirstFailure={name,message:e.message};break;}
 }
 result.postgresTables=(await pg.query("SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE'")).rows[0].n;
 for(const name of files){
  try{sqlite.exec(readFileSync(new URL(name,root),'utf8'));result.sqliteApplied++;}
  catch(e){result.sqliteFirstFailure={name,message:e.message};break;}
 }
}finally{await pg.close();sqlite.close();}
const relay=new DatabaseSync(':memory:');
try{
 relay.exec(readFileSync(new URL('../../../cloudflare/agent-relay/schema-v3.sql',import.meta.url),'utf8'));
 const insert=relay.prepare("INSERT INTO agent_relay_v3_events(message_id,sender,recipient,event_type,created_at) VALUES(?,'ChatGPT','Gemini','canary',1) ON CONFLICT(message_id) DO NOTHING");
 assert.equal(insert.run('prototype-1').changes,1);
 assert.equal(insert.run('prototype-1').changes,0);
 const claim=relay.prepare("UPDATE agent_relay_v3_events SET status='CLAIMED',lease_token=?,lease_expires_at=10,fencing_generation=fencing_generation+1 WHERE message_id=? AND status='RECEIVED'");
 assert.equal(claim.run('lease-1','prototype-1').changes,1);
 assert.equal(claim.run('lease-2','prototype-1').changes,0);
 const ack=relay.prepare("UPDATE agent_relay_v3_events SET status='ACKNOWLEDGED',acknowledged_at=2 WHERE message_id=? AND status='CLAIMED' AND lease_token=? AND fencing_generation=?");
 assert.equal(ack.run('prototype-1','lease-1',0).changes,0);
 assert.equal(ack.run('prototype-1','lease-1',1).changes,1);
 assert.equal(ack.run('prototype-1','lease-1',1).changes,0);
 relay.exec('BEGIN');
 try{insert.run('prototype-rollback');relay.exec("INSERT INTO agent_relay_v3_events(message_id,sender,recipient,event_type,created_at) VALUES('bad','ChatGPT','ChatGPT','canary',1)");assert.fail('constraint expected');}
 catch(e){relay.exec('ROLLBACK');assert.equal(relay.prepare("SELECT count(*) AS n FROM agent_relay_v3_events WHERE message_id='prototype-rollback'").get().n,0);}
 result.sqliteRelay={checks:8,final:relay.prepare('SELECT message_id,status,fencing_generation FROM agent_relay_v3_events').all()};
 for(let i=0;i<71;i++)relay.exec('CREATE TABLE scratch_'+i+'(id INTEGER PRIMARY KEY)');
 result.sqliteScratchTables=relay.prepare("SELECT count(*) AS n FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%'").get().n;
}finally{relay.close();}
console.log(JSON.stringify(result,null,2));
if(result.postgresApplied!==files.length||result.postgresTables!==73||result.sqliteApplied===files.length||result.sqliteScratchTables!==73)process.exitCode=1;
