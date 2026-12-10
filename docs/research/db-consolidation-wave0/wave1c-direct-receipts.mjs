// Research: execute actual adapters against direct physical receipt storage, no views.
import {readFile,writeFile,unlink} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
const source=await readFile(new URL('./wave1b-receipts-prototype.mjs',import.meta.url),'utf8');
const marker=' console.log(JSON.stringify({passed,migrations:files.length,before,after:await count(),physicalSavings:4,production:false,engine:';
if(!source.includes(marker))throw Error('prior harness drift');
const extra=`
 async function directModule(path,replacements){
  let code=await readFile(new URL(path,import.meta.url),'utf8');
  for(const [from,to] of replacements){
   if(code.split(from).length!==2)throw Error('adapter source drift: '+from);
   code=code.replace(from,to);
  }
  return import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
 }
 const ackDirect=await directModule('../../../cloud/hatchable/lib/continuum-ack.js',[
  ['INSERT INTO brain_continuum_receipts','INSERT INTO wave1_receipt_anchor'],
  ['(receipt_id,delivery_id,source,payload_sha256,route_sha)','(receipt_id,delivery_id,source,payload_sha256,route_sha,status)'],
  ['SELECT $1,$2,$3,$4,$9 FROM','SELECT $1,$2,$3,$4,$9,\\'acknowledged\\' FROM'],
  ['FROM brain_continuum_receipts WHERE delivery_id=$1','FROM wave1_receipt_anchor WHERE delivery_id=$1']
 ]);
 const destinyDirect=await directModule('../../../src/destiny-completion-ledger.mjs',[
  ["'./destiny-executor-attestation.mjs'",JSON.stringify(new URL('../../../src/destiny-executor-attestation.mjs',import.meta.url).href)],
  ['SELECT delivery_id AS "deliveryId"','SELECT destiny_delivery_id AS "deliveryId"'],
  ['FROM brain_destiny_completions WHERE delivery_id=$1','FROM wave1_receipt_anchor WHERE destiny_delivery_id=$1'],
  ['INSERT INTO brain_destiny_completions','INSERT INTO wave1_receipt_anchor'],
  ['(delivery_id,task_id,source_sha,request_sha,route_sha,receipt_sha,','(destiny_delivery_id,task_id,source_sha,request_sha,route_sha,receipt_sha,'],
  ['key_id,result_sha)','key_id,result_sha,destiny_status)'],
  ['SELECT $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12','SELECT $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,\\'signed-executor-receipt\\''],
  ['RETURNING delivery_id AS "deliveryId"','RETURNING destiny_delivery_id AS "deliveryId"']
 ]);
 await check('direct cutover removes both compatibility views atomically',async()=>{
  await db.exec('BEGIN');await db.exec('DROP VIEW brain_continuum_receipts; DROP VIEW brain_destiny_completions');await db.exec('COMMIT');
  assert.equal(Number((await q("SELECT count(*) AS n FROM pg_views WHERE schemaname='public' AND viewname IN ('brain_continuum_receipts','brain_destiny_completions')"))[0].n),0);
  assert.equal(await count(),before-4);
 });
 await check('direct adapters replay historical receipts and preserve identities',async()=>{
  assert.equal((await ackDirect.recordContinuumAck({db,ack:await ack(a,{},ackDirect.verifyContinuumAck)})).created,false);
  assert.equal((await destinyDirect.recordDestinyCompletion(args(b))).created,false);
  assert.deepEqual((await q('SELECT id,receipt_id,delivery_id,source,payload_sha256,route_sha,status,created_at FROM wave1_receipt_anchor WHERE delivery_id=$1',[a.deliveryId]))[0],oldA[0]);
 });
 await check('new direct authenticated writes and conflict denial',async()=>{
  const e=await register('direct-ack-001','mahoraga-cloud'),f=await register('direct-destiny-001','destiny-codex-cloud');
  assert.equal((await ackDirect.recordContinuumAck({db,ack:await ack(e,{},ackDirect.verifyContinuumAck)})).created,true);
  assert.equal((await destinyDirect.recordDestinyCompletion(args(f))).created,true);
  await assert.rejects(destinyDirect.recordDestinyCompletion(args(f,{resultSha:'9'.repeat(64)})),/conflict/);
  assert.equal(Number((await q('SELECT count(*) AS n FROM wave1_receipt_anchor WHERE destiny_delivery_id=$1',[f.deliveryId]))[0].n),1);
 });
 await check('direct lost acknowledgment reconciles once, no cross-domain access',async()=>{
  const i=await register('direct-lost-ack','destiny-codex-cloud');let writes=0;
  const connection={query:async(s,p)=>{const r=await db.query(s,p);if(s.includes('INSERT INTO wave1_receipt_anchor')){writes++;throw Error('synthetic lost ack')}return r}};
  assert.equal((await destinyDirect.recordDestinyCompletion(args(i,{},connection))).reconciled,true);assert.equal(writes,1);
  await assert.rejects(destinyDirect.recordDestinyCompletion(args(a)),/route-unadmitted/);
 });
 console.log('DIRECT_RECEIPT_VIEWS_REMOVED=2');
`;
const tmp=new URL('./.wave1c-'+randomUUID()+'.mjs',import.meta.url);
try{
 await writeFile(tmp,source.replace('async function ack(i,patch={})','async function ack(i,patch={},verify=verifyContinuumAck)').replace('return verifyContinuumAck({','return verify({').replace(marker,extra+marker),{flag:'wx'});
 const r=spawnSync(process.execPath,[fileURLToPath(tmp)],{stdio:'inherit',env:process.env});
 if(r.status!==0)process.exitCode=r.status??1;
}finally{await unlink(tmp)}
