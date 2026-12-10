import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const load=p=>readFile(new URL(p,import.meta.url),'utf8');
export async function exerciseOmniEvidence(db,apply){
 const q=async(s,p=[]) => (await db.query(s,p)).rows;
 const id=(await q("INSERT INTO brain_omni_shadow_events(nonce,payload,payload_sha256,repository,source_sha) VALUES('wave1j-fixture-0001','{}',$1,'michaeljwilliams0123/Ultron.MW',$2) RETURNING id",['a'.repeat(64),'b'.repeat(40)]))[0].id;
 const sig="INSERT INTO brain_omni_advisory_signatures(event_id,signer_fingerprint,signature) VALUES($1,$2,'advisory-only')";
 const tool="INSERT INTO brain_omni_candidate_tools(tool_name,manifest,manifest_sha256) VALUES($1,'{}',$2)";
 await q(sig,[id,'c'.repeat(64)]);await q(tool,['candidate.one','d'.repeat(64)]);
 const snap=async()=>[await q('SELECT * FROM brain_omni_advisory_signatures'),await q('SELECT * FROM brain_omni_candidate_tools')];
 const original=await snap();
 if(!process.env.WAVE1J_RED){
  const sql=await load('./wave1j-omni-evidence.sql');
  await db.query('BEGIN');await db.exec(sql);await db.query('ROLLBACK');assert.deepEqual(await snap(),original);
  await apply(sql);
 }
 assert.equal(Number((await q("SELECT count(*) AS n FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE' AND table_name IN ('brain_omni_evidence','brain_omni_advisory_signatures','brain_omni_candidate_tools')"))[0].n),1);
 assert.deepEqual(await snap(),original);
 await q(sig,[id,'e'.repeat(64)]);await q(tool,['candidate.two','f'.repeat(64)]);
 await assert.rejects(q(sig,[id,'c'.repeat(64)]),/unique/);
 await assert.rejects(q(tool,['candidate.one','d'.repeat(64)]),/unique/);
 await assert.rejects(q(sig,['00000000-0000-0000-0000-000000000000','e'.repeat(64)]),/foreign key/);
 await assert.rejects(q("INSERT INTO brain_omni_candidate_tools(tool_name,manifest,manifest_sha256,is_active) VALUES('candidate.bad','{}',$1,true)",['f'.repeat(64)]),/check/);
 await assert.rejects(q("INSERT INTO brain_omni_advisory_signatures(event_id,signer_fingerprint,signature,advisory_only) VALUES($1,$2,'advisory-only',false)",[id,'f'.repeat(64)]),/check/);
 for(const table of ['brain_omni_advisory_signatures','brain_omni_candidate_tools'])await assert.rejects(q('DELETE FROM '+table),/append-only/);
 await assert.rejects(q("UPDATE brain_omni_candidate_tools SET is_active=true"),/append-only/);
 await assert.rejects(q("UPDATE brain_omni_advisory_signatures SET signature='changed-signature'"),/append-only/);
 assert.equal((await q("SELECT count(*)::int AS n FROM brain_omni_advisory_signatures"))[0].n,2);
 assert.equal((await q("SELECT count(*)::int AS n FROM brain_omni_candidate_tools"))[0].n,2);
 await q("UPDATE brain_omni_shadow_events SET current_state='PERSISTED' WHERE id=$1",[id]);
 assert.equal((await q("SELECT count(*)::int AS n FROM brain_omni_transition_events WHERE event_id=$1",[id]))[0].n,1);
}
