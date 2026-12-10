// Research only: direct SQL paths replace all three event compatibility views.
import {readFile,writeFile,unlink} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
const source=await readFile(new URL('./wave1b-events-prototype.mjs',import.meta.url),'utf8');
const marker=' console.log(JSON.stringify({passed,migrations:files.length,before,after:await count(),physicalSavings:3,production:false,engine:';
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
 const councilDirect=await directModule('../../../cloud/hatchable/lib/council-ledger.js',[
  ['INSERT INTO brain_council_execution_events(execution_key,seq,from_state,to_state)','INSERT INTO brain_readback_oracle_events(council_execution_key,council_seq,council_from_state,council_to_state,council_detail)'],
  ['SELECT execution_key,1,NULL,state FROM','SELECT execution_key,1,NULL,state,\\'{}\\'::jsonb FROM'],
  ['INSERT INTO brain_council_execution_events(execution_key,seq,from_state,to_state,detail)','INSERT INTO brain_readback_oracle_events(council_execution_key,council_seq,council_from_state,council_to_state,council_detail)']
 ]);
 const repairDirect=await directModule('../../../src/autonomous-repair-postgres-ledger.mjs',[
  ['INSERT INTO brain_autonomous_repair_events(repair_id,version,from_phase,to_phase)','INSERT INTO brain_readback_oracle_events(repair_id,version,from_phase,to_phase)']
 ]);
 await check('direct event cutover: remove three views and reroute native trigger',async()=>{
  const pre=await q('SELECT seq,event_id,from_state,to_state,recorded_at FROM brain_omni_transition_events ORDER BY seq');
  await db.exec('BEGIN');
  await db.exec("CREATE OR REPLACE FUNCTION brain_omni_audit_transition() RETURNS TRIGGER AS $$ BEGIN INSERT INTO brain_readback_oracle_events(omni_seq,omni_event_id,omni_from_state,omni_to_state,recorded_at) VALUES(nextval('brain_omni_transition_events_seq_seq'),NEW.id,OLD.current_state,NEW.current_state,statement_timestamp()); RETURN NULL; END; $$ LANGUAGE plpgsql; DROP VIEW brain_council_execution_events; DROP VIEW brain_omni_transition_events; DROP VIEW brain_autonomous_repair_events");
  await db.exec('COMMIT');
  assert.equal(Number((await q("SELECT count(*) AS n FROM pg_views WHERE schemaname='public' AND viewname IN ('brain_council_execution_events','brain_omni_transition_events','brain_autonomous_repair_events')"))[0].n),0);
  assert.deepEqual(await q('SELECT omni_seq AS seq,omni_event_id AS event_id,omni_from_state AS from_state,omni_to_state AS to_state,recorded_at FROM brain_readback_oracle_events WHERE omni_event_id IS NOT NULL ORDER BY omni_seq'),pre);
  assert.equal(await count(),before-3);
 });
 await check('direct Council reservation and compare-and-set transitions',async()=>{
  const item=await councilDirect.reserveExecution(db,{...input,ordinal:4});assert.equal(item.created,true);
  assert.equal((await councilDirect.reserveExecution(db,{...input,ordinal:4})).created,false);
  assert.equal((await councilDirect.transitionExecution(db,{key:item.record.key,from:'reserved',to:'dispatched'})).ok,true);
  assert.equal((await councilDirect.transitionExecution(db,{key:item.record.key,from:'reserved',to:'dispatched'})).ok,false);
  assert.equal(Number((await q('SELECT count(*) AS n FROM brain_readback_oracle_events WHERE council_execution_key=$1',[item.record.key]))[0].n),2);
 });
 await check('direct repair CAS and Omni trigger persist distinct new events',async()=>{
  const r=repairDirect.createPostgresAutonomousRepairLedger({db});
  assert.equal((await r.transition({id:repairId,fingerprint:digest,from:'applied',to:'verifying',expectedVersion:2})).version,3);
  const id='18cd0177-014d-4c2a-a40e-924f15a2af98';
  await db.query("INSERT INTO brain_omni_shadow_events(id,nonce,payload,payload_sha256,repository,source_sha) VALUES($1,'prototype-nonce-002','{}',$2,'michaeljwilliams0123/Ultron.MW',$3)",[id,digest,sha]);
  await db.query("UPDATE brain_omni_shadow_events SET current_state='PERSISTED' WHERE id=$1",[id]);
  const row=(await q('SELECT omni_seq,omni_to_state FROM brain_readback_oracle_events WHERE omni_event_id=$1',[id]))[0];
  assert.equal(row.omni_to_state,'PERSISTED');assert.ok(BigInt(row.omni_seq)>BigInt(oldOmni[0].seq));
 });
 console.log('DIRECT_EVENT_VIEWS_REMOVED=3');
`;
const tmp=new URL('./.wave1c-events-'+randomUUID()+'.mjs',import.meta.url);
try{
 await writeFile(tmp,source.replace(marker,()=>extra+marker),{flag:'wx'});
 const r=spawnSync(process.execPath,[fileURLToPath(tmp),'--historical'],{stdio:'inherit',env:process.env});
 if(r.status!==0)process.exitCode=r.status??1;
}finally{await unlink(tmp)}
