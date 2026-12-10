// DISPOSABLE RESEARCH ONLY: exact historical schema plus synthetic rows.
import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
const load=p=>readFile(new URL(p,import.meta.url),'utf8');
const db=new PGlite();
const q=async(s,p=[]) => (await db.query(s,p)).rows;
const sha='a'.repeat(40), other='b'.repeat(40);
const approval="INSERT INTO brain_github_approval_nonces(nonce,operation,target_resource,approval_timestamp,expires_at) VALUES($1,'repo.inspect','sandbox',clock_timestamp(),clock_timestamp()+interval '5 minutes') ON CONFLICT(nonce) DO NOTHING RETURNING nonce";
const approvalProjection='SELECT nonce,operation,target_resource,approval_timestamp,expires_at,consumed_at FROM brain_github_approval_nonces WHERE nonce IS NOT NULL ORDER BY nonce';
let passed=0;
async function check(name,fn){await fn();passed++;console.log('PASS '+name);}
try{
 const historical=process.argv.includes('--historical');
 let migrations=0;
 if(historical){
  const root=new URL('../../../cloud/hatchable/migrations/',import.meta.url);
  const files=(await readdir(root)).filter(n=>/^\d{4}_.*\.sql$/.test(n)&&Number(n.slice(0,4))<=59).sort();
  for(const file of files)await db.exec(await readFile(new URL(file,root),'utf8'));
  migrations=files.length;
  for(const file of ['wave1b-receipts-prototype.sql','wave1-prototype.sql','wave1b-events-prototype.sql']){
   const migration=await load('./'+file);
   await db.transaction(tx=>tx.exec(migration));
  }
 }else{
  await db.exec(await load('../../../cloud/hatchable/migrations/0037_github_approval_nonces.sql'));
  const release=await load('../../../cloud/hatchable/migrations/0054_standing_release_policy.sql');
  const marker='CREATE TABLE IF NOT EXISTS brain_release_dispatch_nonces';
  assert.equal(release.split(marker).length,2);
  await db.exec(release.slice(release.indexOf(marker)));
 }
 const route=await load('../../../cloud/hatchable/api/brain/release-authorization-wakeup.js');
 const getSql=table=>{const match=route.match(new RegExp("'(INSERT INTO "+table+"[^']+)'"));assert.ok(match);return match[1];};
 const nonce=getSql('brain_release_dispatch_nonces'), window=getSql('brain_release_dispatch_windows');
 const count=async()=>Number((await q("SELECT count(*) AS n FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE'"))[0].n);
 const baseline=await count();
 assert.equal(baseline,historical?63:3);
 await check('seed all three domains, including identical nonce strings',async()=>{
  assert.equal((await q(approval,['shared-nonce'])).length,1);
  assert.equal((await q(nonce,['shared-nonce'])).length,1);
  assert.equal((await q(window,[sha])).length,1);
  assert.equal(await count(),baseline);
 });
 const before=await q(approvalProjection), oldNonce=await q('SELECT * FROM brain_release_dispatch_nonces ORDER BY nonce'), oldWindow=await q('SELECT * FROM brain_release_dispatch_windows ORDER BY source_sha,window_id');
 const migration=await load('./wave1h-dispatch-replay-prototype.sql');
 await check('rollback preserves all original tables and rows',async()=>{
  await assert.rejects(db.transaction(async tx=>{await tx.exec(migration);throw Error('rollback probe');}),/rollback probe/);
  assert.equal(await count(),baseline);
  assert.deepEqual(await q(approvalProjection),before);
  assert.deepEqual(await q('SELECT * FROM brain_release_dispatch_nonces ORDER BY nonce'),oldNonce);
  assert.deepEqual(await q('SELECT * FROM brain_release_dispatch_windows ORDER BY source_sha,window_id'),oldWindow);
 });
 await check('atomic consolidation preserves exact rows and removes two physical tables',async()=>{
  await db.transaction(tx=>tx.exec(migration));
  assert.equal(await count(),baseline-2);
  assert.deepEqual(await q(approvalProjection),before);
  assert.deepEqual(await q('SELECT * FROM brain_release_dispatch_nonces ORDER BY nonce'),oldNonce);
  assert.deepEqual(await q('SELECT * FROM brain_release_dispatch_windows ORDER BY source_sha,window_id'),oldWindow);
 });
 await check('legacy approval replay remains blocked and independent',async()=>{
  assert.equal((await q(approval,['shared-nonce'])).length,0);
  assert.equal((await q(approval,['new-nonce'])).length,1);
 });
 // The real route uses no conflict target for both release claims.
 await check('legacy dispatch view preserves real endpoint insert and replay behavior',async()=>{
  assert.equal((await q(nonce,['shared-nonce'])).length,0);
  assert.equal((await q(nonce,['new-nonce'])).length,1);
  assert.equal((await q(nonce,['new-nonce'])).length,0);
 });
 await check('legacy window view preserves real endpoint claim and replay',async()=>{
  assert.equal((await q(window,[sha])).length,0);
  assert.equal((await q(window,[other])).length,1);
  assert.equal((await q(window,[other])).length,0);
 });
 await check('malformed mixed domain and incomplete window denied',async()=>{
  await assert.rejects(q("INSERT INTO brain_github_approval_nonces(nonce,dispatch_nonce) VALUES('bad','bad')"),/check constraint/);
  await assert.rejects(q("INSERT INTO brain_github_approval_nonces(dispatch_source_sha) VALUES($1)",[sha]),/check constraint/);
  await assert.rejects(q("INSERT INTO brain_github_approval_nonces(dispatch_source_sha,dispatch_window_id) VALUES('bad',1)"),/check constraint/);
 });
 await check('direct route SQL after compatibility removal remains single-use',async()=>{
  await db.exec('DROP VIEW brain_release_dispatch_nonces; DROP VIEW brain_release_dispatch_windows');
  const directNonce=nonce.replace('brain_release_dispatch_nonces(nonce)','brain_github_approval_nonces(dispatch_nonce)').replace('RETURNING nonce','RETURNING dispatch_nonce AS nonce');
  const directWindow=window.replace('brain_release_dispatch_windows(source_sha,window_id)','brain_github_approval_nonces(dispatch_source_sha,dispatch_window_id)').replace('RETURNING window_id','RETURNING dispatch_window_id AS window_id');
  assert.equal((await q(directNonce,['new-nonce'])).length,0);
  assert.equal((await q(directNonce,['direct-nonce'])).length,1);
  assert.equal((await q(directNonce,['direct-nonce'])).length,0);
  assert.equal((await q(directWindow,[other])).length,0);
  assert.equal((await q(directWindow,['c'.repeat(40)])).length,1);
  assert.equal((await q(directWindow,['c'.repeat(40)])).length,0);
  assert.equal(await count(),baseline-2);
 });
 await check('serialized duplicate claims admit one winner per domain',async()=>{
  const results=await Promise.all(Array.from({length:32},()=>q("INSERT INTO brain_github_approval_nonces(dispatch_nonce) VALUES('parallel-nonce') ON CONFLICT DO NOTHING RETURNING dispatch_nonce")));
  assert.equal(results.flat().length,1);
 });
 const after=await count();
 let projected=null;
 if(historical){
  await check('pending admin migrations remain compatible with consolidated historical schema',async()=>{
   const root=new URL('../../../cloud/hatchable/migrations/',import.meta.url);
   const files=(await readdir(root)).filter(n=>/^006[0-3]_.*\.sql$/.test(n)).sort();
   assert.equal(files.length,4);
   for(const file of files)await db.transaction(async tx=>tx.exec(await readFile(new URL(file,root),'utf8')));
   projected=await count();
   assert.equal(projected,67);
  });
 }
 console.log(JSON.stringify({passed,migrations,physicalBefore:baseline,physicalAfter:after,projected,integratedSavings:historical?6:2,production:false,nativeConcurrency:false}));
}finally{await db.close();}
