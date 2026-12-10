// Synthetic evidence only; disposable PGlite. No external account access.
import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {generateKeyPairSync,sign,createHmac} from 'node:crypto';
import {verifyContinuumAck,recordContinuumAck} from '../../../cloud/hatchable/lib/continuum-ack.js';
import {recordDestinyCompletion} from '../../../src/destiny-completion-ledger.mjs';
import {canonicalDestinyReceipt,DESTINY_RECEIPT_SCHEMA} from '../../../src/destiny-executor-attestation.mjs';
const {PGlite}=createRequire(process.env.ULTRON_DEPENDENCY_ROOT+'/package.json')('@electric-sql/pglite');
const db=new PGlite();let passed=0;
const q=async(s,p)=>(await db.query(s,p)).rows;
const check=async(n,f)=>{await f();passed++;console.log('PASS',n)};
const count=async()=>Number((await q("SELECT count(*) AS n FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind='r'"))[0].n);
const root=new URL('../../../cloud/hatchable/migrations/',import.meta.url);
const files=(await readdir(root)).filter(n=>/^\d{4}_.*\.sql$/.test(n)&&Number(n.slice(0,4))<=59).sort();
const now=Date.parse('2026-11-02T20:00:00.000Z'),sha='b'.repeat(40),req='a'.repeat(64),route='c'.repeat(64),auth='d'.repeat(64),repository='michaeljwilliams0123/Ultron.MW';
const {publicKey,privateKey}=generateKeyPairSync('ed25519');
const trust={state:'configured',executionLane:'codex-cloud',githubActor:'michaeljwilliams0123',environmentFingerprint:'e'.repeat(64),keyId:'destiny-executor-k1',publicKeyPem:publicKey.export({type:'spki',format:'pem'})};
async function register(suffix,source,withRoute=true){
 const deliveryId='continuum-prototype-'+suffix,taskId='ucc-prototype-'+suffix;
 const row=(await q("INSERT INTO brain_tasks(task_key,objective) VALUES($1,'prototype') RETURNING id",[taskId]))[0];
 await db.query("INSERT INTO brain_continuum_outbox(task_id,objective_id,delivery_id,idempotency_key,repository,source_sha,authority_sha,request_sha,lease_generation,expires_at,effect) VALUES($1,$2,$3,$4,$5,$6,$7,$8,1,now()+interval '1 hour','read')",[row.id,taskId,deliveryId,'key-'+suffix,repository,sha,auth,req]);
 if(withRoute)await db.query("INSERT INTO brain_continuum_routes(delivery_id,source,route_sha) VALUES($1,$2,$3)",[deliveryId,source,route]);
 return {deliveryId,taskId,number:Number(row.id),source};
}
function args(i,patch={},connection=db){
 const intent={repository,taskId:i.taskId,deliveryId:i.deliveryId,requestSha:req,sourceSha:sha,routeSha:route,effect:'read',maxPaidCents:0};
 const receipt={schema:DESTINY_RECEIPT_SCHEMA,...intent,authorId:'destiny-codex',executionLane:'codex-cloud',githubActor:trust.githubActor,environmentFingerprint:trust.environmentFingerprint,keyId:trust.keyId,status:'completed',resultSha:'f'.repeat(64),issuedAt:'2026-11-02T19:59:00.000Z',expiresAt:'2026-11-02T20:01:00.000Z',...patch};
 return {db:connection,intent,receipt,signature:sign(null,Buffer.from(canonicalDestinyReceipt(receipt)),privateKey).toString('base64'),trust,observedGitHubActor:trust.githubActor,now};
}
async function ack(i,patch={}){
 const secret='synthetic-ack-key-only-32-byte-test-material',timestamp=String(now/1000);
 const raw=JSON.stringify({schema:'ultron.continuum-ack.v1',source:i.source,receiptId:'receipt-'+i.deliveryId,deliveryId:i.deliveryId,taskId:i.number,sourceSha:sha,requestSha:req,authoritySha:auth,routeSha:route,leaseGeneration:1,status:'acknowledged',maxPaidCents:0,...patch});
 return verifyContinuumAck({raw,timestamp,signature:'sha256='+createHmac('sha256',secret).update(timestamp+'.'+raw).digest('hex'),secret,expectedSource:i.source,now});
}
try{
 for(const f of files)await db.exec(await readFile(new URL(f,root),'utf8'));
 const a=await register('ack-001','mahoraga-cloud'),b=await register('destiny-001','destiny-codex-cloud');
 await check('original authenticated ACK and signed completion adapters',async()=>{
  assert.equal((await recordContinuumAck({db,ack:await ack(a)})).created,true);
  assert.equal((await recordDestinyCompletion(args(b))).created,true);
 });
 const oldA=await q('SELECT * FROM brain_continuum_receipts'),oldB=await q('SELECT * FROM brain_destiny_completions');
 const before=await count(),sql=await readFile(new URL('./wave1b-receipts-prototype.sql',import.meta.url),'utf8');
 await check('transactional rollback',async()=>{
  await db.exec('BEGIN');try{await db.exec(sql);assert.equal(await count(),before-1)}finally{await db.exec('ROLLBACK')}
  assert.equal(await count(),before);assert.deepEqual(await q('SELECT * FROM brain_destiny_completions'),oldB);
 });
 await check('physical reduction with exact original receipt fields',async()=>{
  await db.exec('BEGIN');await db.exec(sql);await db.exec('COMMIT');
  assert.equal(await count(),before-1);
  assert.deepEqual(await q('SELECT * FROM brain_continuum_receipts'),oldA);
  assert.deepEqual(await q('SELECT * FROM brain_destiny_completions'),oldB);
 });
 await check('actual adapters retain exact replay and conflicting receipt denial',async()=>{
  assert.equal((await recordContinuumAck({db,ack:await ack(a)})).created,false);
  assert.equal((await recordDestinyCompletion(args(b))).created,false);
  await assert.rejects(recordContinuumAck({db,ack:await ack(a,{receiptId:'different-receipt-0001'})}),/conflict/);
  await assert.rejects(recordDestinyCompletion(args(b,{resultSha:'9'.repeat(64)})),/conflict/);
 });
 await check('new authenticated receipts write through both compatibility views',async()=>{
  const c=await register('ack-002','destiny-work'),d=await register('destiny-002','destiny-codex-cloud');
  assert.equal((await recordContinuumAck({db,ack:await ack(c)})).created,true);
  assert.equal((await recordDestinyCompletion(args(d))).created,true);
  assert.equal(Number((await q('SELECT count(*) AS n FROM brain_continuum_receipts'))[0].n),2);
  assert.equal(Number((await q('SELECT count(*) AS n FROM brain_destiny_completions'))[0].n),2);
 });
 await check('wrong route and unregistered route cannot admit signed completion',async()=>{
  await assert.rejects(recordDestinyCompletion(args(a)),/route-unadmitted/);
  const i=await register('no-route-001','destiny-codex-cloud',false);
  await assert.rejects(recordDestinyCompletion(args(i)),/route-unadmitted/);
 });
 await check('lost write acknowledgement reconciles without second insert',async()=>{
  const i=await register('destiny-lost-ack','destiny-codex-cloud');let inserts=0;
  const connection={query:async(s,p)=>{const r=await db.query(s,p);if(s.includes('INSERT INTO brain_destiny_completions')){inserts++;throw Error('synthetic lost ack')}return r}};
  const r=await recordDestinyCompletion(args(i,{},connection));assert.equal(r.reconciled,true);assert.equal(inserts,1);
 });
 await check('immutable typed evidence and domain isolation',async()=>{
  await assert.rejects(db.query("UPDATE brain_continuum_receipts SET status='acknowledged' WHERE delivery_id=$1",[a.deliveryId]),/forbidden/i);
  await assert.rejects(db.query("DELETE FROM brain_destiny_completions WHERE delivery_id=$1",[b.deliveryId]),/forbidden/i);
  await assert.rejects(db.exec('TRUNCATE wave1_receipt_anchor'),/forbidden/i);
  await assert.rejects(db.query("INSERT INTO wave1_receipt_anchor(delivery_id,destiny_delivery_id,route_sha) VALUES($1,$2,$3)",[a.deliveryId,b.deliveryId,route]),/check constraint/i);
 });
 const start=await count();
 await check('integrated historical schema: all four savings coexist',async()=>{
  await db.exec('BEGIN');await db.exec(await readFile(new URL('./wave1-prototype.sql',import.meta.url),'utf8'));await db.exec(await readFile(new URL('./wave1b-events-prototype.sql',import.meta.url),'utf8'));await db.exec('COMMIT');
  assert.equal(await count(),start-3);assert.equal(await count(),before-4);
  assert.equal((await recordDestinyCompletion(args(b))).created,false);
 });
 console.log(JSON.stringify({passed,migrations:files.length,before,after:await count(),physicalSavings:4,production:false,engine:'PGlite'}));
}finally{await db.close()}
