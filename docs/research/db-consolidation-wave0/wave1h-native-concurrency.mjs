// Research only: native PostgreSQL 16.16, isolated loopback cluster, synthetic data.
import assert from 'node:assert/strict';
import {readFile,readdir,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import EmbeddedPostgres from 'embedded-postgres';
const temp=await mkdtemp(join(tmpdir(),'ultron-wave1h-native-'));
const pg=new EmbeddedPostgres({databaseDir:join(temp,'db'),user:'postgres',password:randomUUID(),port:55432,persistent:false,postgresFlags:['-c','listen_addresses=127.0.0.1','-c','unix_socket_directories='+temp],onLog:()=>{}});
const clients=[];
const load=p=>readFile(new URL(p,import.meta.url),'utf8');
const sha='d'.repeat(40);
let passed=0,started=false;
async function check(name,fn){await fn();passed++;console.log('PASS '+name);}
async function connect(){const c=pg.getPgClient('postgres','127.0.0.1');await c.connect();clients.push(c);return c;}
try{
 await pg.initialise();await pg.start();started=true;
 const db=await connect();
 const q=async(s,p=[]) => (await db.query(s,p)).rows;
 const version=(await q("SELECT current_setting('server_version') AS v"))[0].v;
 assert.match(version,/^16\.16(?:\s|$)/);
 const root=new URL('../../../cloud/hatchable/migrations/',import.meta.url);
 const files=(await readdir(root)).filter(n=>/^\d{4}_.*\.sql$/.test(n)&&Number(n.slice(0,4))<=59).sort();
 for(const f of files)await db.query(await readFile(new URL(f,root),'utf8'));
 assert.equal(files.length,62);
 const count=async()=>Number((await q("SELECT count(*) AS n FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE'"))[0].n);
 assert.equal(await count(),67);
 for(const f of ['wave1b-receipts-prototype.sql','wave1-prototype.sql','wave1b-events-prototype.sql']){
  await db.query('BEGIN');await db.query(await load('./'+f));await db.query('COMMIT');
 }
 assert.equal(await count(),63);
 await q("INSERT INTO brain_github_approval_nonces(nonce,operation,target_resource,approval_timestamp,expires_at) SELECT 'synthetic-'||n,'repo.inspect','scratch',now(),now()+interval '5 minutes' FROM generate_series(1,701) n");
 await q("INSERT INTO brain_release_dispatch_nonces(nonce) SELECT 'synthetic-'||n FROM generate_series(1,11) n");
 await q("INSERT INTO brain_release_dispatch_windows(source_sha,window_id) SELECT $1,n FROM generate_series(1,8) n",[sha]);
 const a="SELECT nonce,operation,target_resource,approval_timestamp,expires_at,consumed_at FROM brain_github_approval_nonces WHERE nonce IS NOT NULL ORDER BY nonce";
 const b="SELECT * FROM brain_release_dispatch_nonces ORDER BY nonce";
 const c="SELECT * FROM brain_release_dispatch_windows ORDER BY source_sha,window_id";
 const snapshot=async()=>[await q(a),await q(b),await q(c)];
 const original=await snapshot();
 await check('native rollback restores 720 synthetic rows and all tables',async()=>{
  await db.query('BEGIN');await db.query(await load('./wave1h-dispatch-replay-prototype.sql'));await db.query('ROLLBACK');
  assert.equal(await count(),63);assert.deepEqual(await snapshot(),original);
 });
 await check('native transactional cutover is lossless at production-like cardinality',async()=>{
  await db.query('BEGIN');await db.query(await load('./wave1h-dispatch-replay-prototype.sql'));await db.query('COMMIT');
  assert.equal(await count(),61);assert.deepEqual(await snapshot(),original);
 });
 const workers=await Promise.all(Array.from({length:16},connect));
 const route=await load('../../../cloud/hatchable/api/brain/release-authorization-wakeup.js');
 const getSql=table=>{const m=route.match(new RegExp("'(INSERT INTO "+table+"[^']+)'"));assert.ok(m);return m[1];};
 const n=getSql('brain_release_dispatch_nonces'), w=getSql('brain_release_dispatch_windows');
 const approval="INSERT INTO brain_github_approval_nonces(nonce,operation,target_resource,approval_timestamp,expires_at) VALUES($1,'repo.inspect','scratch',now(),now()+interval '5 minutes') ON CONFLICT(nonce) DO NOTHING RETURNING nonce";
 async function race(sql,param){const results=await Promise.all(workers.map(client=>client.query(sql,[param])));assert.equal(results.reduce((a,r)=>a+r.rowCount,0),1);}
 await check('16 independent clients admit one approval and one dispatch with overlapping nonce',async()=>{
  await race(approval,'parallel-same');await race(n,'parallel-same');
 });
 await check('16 independent clients admit one real compatibility window',async()=>{await race(w,'e'.repeat(40));});
 await check('lost transaction rollback lets exactly one waiting client win',async()=>{
  const first=workers[0], second=workers[1];
  await first.query('BEGIN');assert.equal((await first.query(n,['rollback-race'])).rowCount,1);
  const pid=(await second.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
  const wait=second.query(n,['rollback-race']);
  let blocked=false;
  try{
   for(let i=0;i<100;i++){
    const state=(await q("SELECT wait_event_type FROM pg_stat_activity WHERE pid=$1",[pid]))[0];
    if(state?.wait_event_type==='Lock'){blocked=true;break;}
    await delay(20);
   }
  }finally{await first.query('ROLLBACK');}
  assert.equal((await wait).rowCount,1);
  assert.equal(blocked,true,'second client must be observed blocked before rollback');
  assert.equal((await db.query(n,['rollback-race'])).rowCount,0);
 });
 await check('direct cutover preserves all native replay fences',async()=>{
  await db.query('DROP VIEW brain_release_dispatch_nonces; DROP VIEW brain_release_dispatch_windows');
  const dn=n.replace('brain_release_dispatch_nonces(nonce)','brain_github_approval_nonces(dispatch_nonce)').replace('RETURNING nonce','RETURNING dispatch_nonce AS nonce');
  const dw=w.replace('brain_release_dispatch_windows(source_sha,window_id)','brain_github_approval_nonces(dispatch_source_sha,dispatch_window_id)').replace('RETURNING window_id','RETURNING dispatch_window_id AS window_id');
  await race(dn,'direct-native');await race(dw,'f'.repeat(40));
  assert.equal((await db.query(dn,['parallel-same'])).rowCount,0);
 });
 await check('all four pending migrations apply on native PostgreSQL',async()=>{
  const pending=(await readdir(root)).filter(n=>/^006[0-3]_.*\.sql$/.test(n)).sort();
  assert.equal(pending.length,4);
  for(const f of pending){await db.query('BEGIN');await db.query(await readFile(new URL(f,root),'utf8'));await db.query('COMMIT');}
  assert.equal(await count(),67);
 });
 console.log(JSON.stringify({passed,version,independentClients:workers.length,historical:files.length,physicalBefore:67,physicalAfter:61,projected:67,syntheticHistoricalRows:720,production:false}));
}finally{
 await Promise.allSettled(clients.map(c=>c.end()));
 if(started)await pg.stop();
 await rm(temp,{recursive:true,force:true});
}
