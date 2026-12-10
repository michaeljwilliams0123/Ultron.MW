import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createComposioPostgresStore} from '../../../integrations/composio/postgres-store.mjs';
import {composioLedgerAdapter} from './wave1l-composio-adapter.mjs';
export async function exerciseComposio(db,apply,workers){
 const q=async(s,p=[]) => (await db.query(s,p)).rows;
 const accountIds={primaryAccountId:'ca_fixture_primary',executorAccountId:'ca_fixture_executor'},customAuthConfigId='ac_fixture_config',hash='a'.repeat(64),sha='b'.repeat(40);
 await q("UPDATE brain_composio_principals SET connected_account_id=$1,custom_auth_config_id=$2,connection_state='active' WHERE principal_key='mw-primary'",[accountIds.primaryAccountId,customAuthConfigId]);
 const make=(db,adapt=false)=>createComposioPostgresStore({db:adapt?composioLedgerAdapter(db):db,accountIds,customAuthConfigId});
 const args={profile:'primary-direct',userId:'synthetic-user-001',sourceSha:sha,configDigest:hash};
 const obs={sessionId:'session_fixture_001',actor:'mw-primary',sourceSha:sha,githubUserId:308995719,repositoryId:1424939667,observationDigest:hash};
 const original=make(db),lease=await original.reserve(args);
 await original.activate({...args,sessionId:obs.sessionId,lease:lease.id});
 assert.equal((await original.recordObservation(obs)).verified,true);
 const snap=async()=>[await q('SELECT * FROM brain_composio_sessions ORDER BY session_id'),await q('SELECT * FROM brain_composio_read_receipts ORDER BY receipt_key')];
 const before=await snap(),sql=await readFile(new URL('./wave1l-composio-ledger.sql',import.meta.url),'utf8');
 await db.query('BEGIN');try{await db.query(sql);}finally{await db.query('ROLLBACK');}
 assert.deepEqual(await snap(),before);
 await apply(sql);assert.deepEqual(await snap(),before);
 const store=make(db,true);
 assert.equal((await store.read(args.profile)).sessionId,obs.sessionId);
 assert.equal((await store.recordObservation(obs)).verified,true);
 await assert.rejects(store.recordObservation({...obs,sessionId:'missing_session'}),/foreign key/);
 await assert.rejects(q('DELETE FROM brain_composio_sessions WHERE session_id=$1',[obs.sessionId]),/foreign key/);
 await assert.rejects(q('UPDATE brain_composio_sessions SET session_id=$1 WHERE session_id=$2',['session_renamed',obs.sessionId]),/foreign key/);
 await assert.rejects(q("UPDATE brain_composio_sessions SET status='active',last_verified_at=NULL WHERE session_id=$1",[obs.sessionId]),/check constraint/);
 const competing={...args,profile:'primary-proxy'};
 const races=await Promise.allSettled(workers.map(c=>make(c,true).reserve(competing)));
 const admitted=races.filter(r=>r.status==='fulfilled');assert.equal(admitted.length,1);
 assert.ok(races.filter(r=>r.status==='rejected').every(r=>/existing active or unsettled/.test(r.reason.message)));
 assert.equal((await store.reconcile({profile:competing.profile,lease:admitted[0].value.id})).reconcileRequired,true);
 await assert.rejects(store.reserve(competing),/existing active or unsettled/);
 assert.equal((await q("SELECT count(*)::int n FROM brain_composio_ledger WHERE domain='session'"))[0].n,2);
 assert.equal((await q("SELECT count(*)::int n FROM brain_composio_ledger WHERE domain='receipt'"))[0].n,2);
}
