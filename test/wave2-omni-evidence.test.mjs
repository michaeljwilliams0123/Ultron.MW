import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {randomBytes} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
const root=new URL('../cloud/hatchable/migrations/',import.meta.url);
const migration=new URL('0059zz_omni_evidence_consolidation.sql',root);
const seedId='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const signature='a'.repeat(64),manifest='b'.repeat(64);
const catalog=async db=>(await db.query("SELECT table_name,table_type FROM information_schema.tables WHERE table_schema='public' AND table_name LIKE 'brain_omni_%' ORDER BY table_name")).rows;
const readSignature=async db=>(await db.query("SELECT event_id,signer_fingerprint,signature,advisory_only,recorded_at FROM brain_omni_advisory_signatures WHERE event_id IS NOT NULL")).rows;
const readCandidate=async db=>(await db.query("SELECT tool_name,manifest,manifest_sha256,is_active,created_at FROM brain_omni_candidate_tools")).rows;
test('Omni lossless consolidation: rollback, one fewer table, no view, row parity and domain fences',async()=>{
 const db=new PGlite();
 try{
  for(const f of ['0008_admin_grants.sql','0049_omni_shadow_evidence.sql'])await db.exec(readFileSync(new URL(f,root),'utf8'));
  await db.query("INSERT INTO brain_omni_shadow_events(id,nonce,payload,payload_sha256,repository,source_sha) VALUES($1,'fixture-omni-0001','{}',$2,'michaeljwilliams0123/Ultron.MW',$3)",[seedId,signature,'a'.repeat(40)]);
  await db.query("INSERT INTO brain_omni_advisory_signatures(event_id,signer_fingerprint,signature,recorded_at) VALUES($1,$2,'historical-signature','2026-12-10T00:00:00Z')",[seedId,signature]);
  await db.query("INSERT INTO brain_omni_candidate_tools(tool_name,manifest,manifest_sha256,created_at) VALUES('fixture.tool','{\"version\":1}',$1,'2026-12-10T01:00:00Z')",[manifest]);
  const before=await catalog(db),sig=await readSignature(db),candidate=await readCandidate(db);
  assert.equal(before.length,4);
  {
   const sql=readFileSync(migration,'utf8');
   // A different access policy must block even a lossless row copy.
   await db.exec('ALTER TABLE brain_omni_candidate_tools ENABLE ROW LEVEL SECURITY');
   await db.exec('BEGIN');
   try{await assert.rejects(db.exec(sql),/omni-evidence-access-policy-mismatch/);}
   finally{await db.exec('ROLLBACK');}
   await db.exec('ALTER TABLE brain_omni_candidate_tools DISABLE ROW LEVEL SECURITY');
   assert.deepEqual(await catalog(db),before);
   assert.deepEqual(await readCandidate(db),candidate);
   await db.exec('BEGIN; '+sql+' ROLLBACK;');
   assert.deepEqual(await catalog(db),before);
   assert.deepEqual(await readSignature(db),sig);
   assert.deepEqual(await readCandidate(db),candidate);
   await db.exec('BEGIN; '+sql+' COMMIT;');
  }
  const after=await catalog(db);
  assert.equal(after.length,3);
  assert.ok(after.every(x=>x.table_type==='BASE TABLE'));
  assert.deepEqual(await readSignature(db),sig);
  assert.deepEqual((await db.query("SELECT tool_name,manifest,manifest_sha256,is_active,recorded_at AS created_at FROM brain_omni_advisory_signatures WHERE evidence_kind='candidate'")).rows,candidate);
  const insert="INSERT INTO brain_omni_advisory_signatures(evidence_kind,advisory_only,tool_name,manifest,manifest_sha256,is_active) VALUES('candidate',NULL,$1,'{}',$2,false)";
  const outcomes=await Promise.allSettled(Array.from({length:16},()=>db.query(insert,['new.candidate',manifest])));
  assert.equal(outcomes.filter(x=>x.status==='fulfilled').length,1);
  await assert.rejects(db.query("INSERT INTO brain_omni_advisory_signatures(evidence_kind,advisory_only,tool_name,manifest,manifest_sha256,is_active) VALUES('candidate',NULL,'bad.active','{}',$1,true)",[manifest]));
  await assert.rejects(db.query("INSERT INTO brain_omni_advisory_signatures(evidence_kind,advisory_only,tool_name,manifest,manifest_sha256,is_active) VALUES('candidate',NULL,'bad.null','{}',$1,NULL)",[manifest]));
  await assert.rejects(db.query("INSERT INTO brain_omni_advisory_signatures(evidence_kind,advisory_only) VALUES('signature',NULL)"));
  await assert.rejects(db.query("INSERT INTO brain_omni_advisory_signatures(event_id,signer_fingerprint,signature) VALUES($1,$2,'duplicate-signature')",[seedId,signature]));
  await assert.rejects(db.query("INSERT INTO brain_omni_advisory_signatures(event_id,signer_fingerprint,signature) VALUES('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',$1,'orphan-signature')",[signature]));
  await assert.rejects(db.query("UPDATE brain_omni_advisory_signatures SET is_active=true WHERE evidence_kind='candidate'"),/append-only/);
  await assert.rejects(db.query("DELETE FROM brain_omni_advisory_signatures WHERE evidence_kind='candidate'"),/append-only/);
  assert.equal((await db.query("SELECT current_state FROM brain_omni_shadow_events WHERE id=$1",[seedId])).rows[0].current_state,'RECEIVED');
 }finally{await db.close()}
});

// Run only against the repository's existing ephemeral PostgreSQL CI service.
const run=promisify(execFile);
test('native PostgreSQL Omni consolidation: independent session admission, rollback and access-policy rejection',
 {skip:process.env.ULTRON_POSTGRES_TEST!=='1',timeout:90000},async()=>{
 const container=process.env.ULTRON_POSTGRES_CONTAINER_ID;
 assert.match(container??'',/^[a-f0-9]{12,64}$/);
 const sentinel=(await run('docker',['exec',container,'printenv','ULTRON_TEST_POSTGRES'],{timeout:10000})).stdout.trim();
 assert.equal(sentinel,'repair-ci-ephemeral-v1');
 const schema='omni_wave2_'+randomBytes(8).toString('hex');
 const args=['exec',container,'psql','-U','ultron','-d','ultron','-X','-q','-t','-A','-F','|','-v','ON_ERROR_STOP=1'];
 const exec=async sql=>(await run('docker',[...args,'-c',"SET statement_timeout='15s'; SET search_path TO "+schema+"; "+sql],{timeout:25000})).stdout.trim();
 const count=()=>exec("SELECT count(*) FROM information_schema.tables WHERE table_schema='"+schema+"' AND table_name LIKE 'brain_omni_%'");
 const data=readFileSync(migration,'utf8');
 await exec('CREATE SCHEMA '+schema);
 try{
  for(const f of ['0008_admin_grants.sql','0049_omni_shadow_evidence.sql'])await exec(readFileSync(new URL(f,root),'utf8'));
  await exec("INSERT INTO brain_omni_shadow_events(id,nonce,payload,payload_sha256,repository,source_sha) VALUES('"+seedId+"','native-omni-0001','{}','"+signature+"','michaeljwilliams0123/Ultron.MW','"+'a'.repeat(40)+"')");
  await exec("INSERT INTO brain_omni_advisory_signatures(event_id,signer_fingerprint,signature,recorded_at) VALUES('"+seedId+"','"+signature+"','historical-signature','2026-12-10T00:00:00Z')");
  await exec("INSERT INTO brain_omni_candidate_tools(tool_name,manifest,manifest_sha256,created_at) VALUES('fixture.tool','{}','"+manifest+"','2026-12-10T01:00:00Z')");
  const signatureBefore=await exec('SELECT to_jsonb(t) FROM brain_omni_advisory_signatures t');
  const candidateBefore=await exec('SELECT to_jsonb(t) FROM brain_omni_candidate_tools t');
  assert.equal(await count(),'4');
  await exec('ALTER TABLE brain_omni_candidate_tools ENABLE ROW LEVEL SECURITY');
  await assert.rejects(exec('BEGIN; '+data+' COMMIT;'),e=>/omni-evidence-access-policy-mismatch/.test(String(e.stderr??e)));
  await exec('ALTER TABLE brain_omni_candidate_tools DISABLE ROW LEVEL SECURITY');
  assert.equal(await count(),'4');
  await exec('BEGIN; '+data+' ROLLBACK;');
  assert.equal(await count(),'4');
  assert.equal(await exec('SELECT to_jsonb(t) FROM brain_omni_candidate_tools t'),candidateBefore);
  assert.equal(await exec('SELECT to_jsonb(t) FROM brain_omni_advisory_signatures t'),signatureBefore);
  await exec('BEGIN; '+data+' COMMIT;');
  assert.equal(await count(),'3');
  assert.equal(await exec("SELECT count(*) FROM information_schema.views WHERE table_schema='"+schema+"'"),'0');
  assert.equal(await exec("SELECT to_jsonb(t)-ARRAY['evidence_kind','tool_name','manifest','manifest_sha256','is_active'] FROM brain_omni_advisory_signatures t WHERE evidence_kind='signature'"),signatureBefore);
  assert.equal(await exec("SELECT to_jsonb(t) FROM (SELECT tool_name,manifest,manifest_sha256,is_active,recorded_at AS created_at FROM brain_omni_advisory_signatures WHERE evidence_kind='candidate') t"),candidateBefore);
  const statement="BEGIN; SELECT pg_backend_pid(); INSERT INTO brain_omni_advisory_signatures(evidence_kind,advisory_only,tool_name,manifest,manifest_sha256,is_active) VALUES('candidate',NULL,'native.race','{}','"+manifest+"',false) ON CONFLICT(tool_name) DO NOTHING RETURNING tool_name; SELECT pg_sleep(0.1); COMMIT;";
  const outcomes=await Promise.all(Array.from({length:16},()=>exec(statement)));
  const parsed=outcomes.map(x=>x.split('\n').filter(Boolean));
  assert.equal(new Set(parsed.map(x=>x[0])).size,16);
  assert.equal(parsed.filter(x=>x.includes('native.race')).length,1);
  assert.equal(await exec("SELECT count(*) FROM brain_omni_advisory_signatures WHERE evidence_kind='candidate'"),'2');
  await assert.rejects(exec("UPDATE brain_omni_advisory_signatures SET is_active=true WHERE evidence_kind='candidate'"),e=>/append-only/.test(String(e.stderr??e)));
  await assert.rejects(exec("INSERT INTO brain_omni_advisory_signatures(evidence_kind,advisory_only,tool_name,manifest,manifest_sha256,is_active) VALUES('candidate',NULL,'bad.null','{}','"+manifest+"',NULL)"),e=>/omni_evidence_kind_guard/.test(String(e.stderr??e)));
 }finally{await exec('DROP SCHEMA IF EXISTS '+schema+' CASCADE');}
});
