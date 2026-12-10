import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {councilLedgerAdapter} from './wave1k-council-adapter.mjs';
import * as memory from '../../../cloud/hatchable/lib/council-memory.js';
export async function exerciseCouncil(db,apply,workers){
 const q=async(s,p=[]) => (await db.query(s,p)).rows;
 const entry={memberId:'ultron-builder',writtenBy:'ultron-builder',kind:'fact',factKey:'native.fixture',body:{value:'first',at:'2026-12-09T00:00:00.000Z'}};
 assert.equal((await memory.appendEntries(db,[entry])).inserted,1);
 const key=Buffer.alloc(32,4);
 const original=await memory.exportSnapshot(db);
 await memory.storeVerifiedSnapshot(db,original,key);
 const score={member_id:'ultron-builder',lane:'agentic',attempts:1,successes:1,rate:0.6667,snapshot_sha256:original.snapshot.sha256};
 assert.equal((await memory.writeScorecardGeneration(db,[score])).inserted,1);
 const snap=async()=>[await q('SELECT * FROM brain_council_memory_entries ORDER BY id'),await q('SELECT * FROM brain_council_scorecard_rows ORDER BY id')];
 const before=await snap(),sql=await readFile(new URL('./wave1k-council-ledger.sql',import.meta.url),'utf8');
 await db.query('BEGIN');try{await db.query(sql);}finally{await db.query('ROLLBACK');}
 assert.deepEqual(await snap(),before);
 await apply(sql);assert.deepEqual(await snap(),before);
 const adapter=councilLedgerAdapter(db);
 assert.deepEqual(await memory.exportSnapshot(adapter),original);
 assert.deepEqual(await memory.readStoredSnapshot(adapter,original.snapshot.sha256,key),original.snapshot);
 assert.equal((await memory.appendEntries(adapter,[entry])).inserted,0);
 assert.equal((await memory.writeScorecardGeneration(adapter,[score])).inserted,0);
 const fresh={...entry,body:{...entry.body,value:'second',at:'2026-12-09T00:00:01.000Z'}};
 const races=await Promise.all(workers.map(c=>memory.appendEntries(councilLedgerAdapter(c),[fresh])));
 assert.equal(races.reduce((n,r)=>n+r.inserted,0),1);
 const next=await memory.exportSnapshot(adapter);
 await memory.storeVerifiedSnapshot(adapter,next,key);
 const score2={...score,snapshot_sha256:next.snapshot.sha256};
 const results=await Promise.all(workers.map(c=>memory.writeScorecardGeneration(councilLedgerAdapter(c),[score2])));
 assert.equal(results.reduce((n,r)=>n+r.inserted,0),1);
 assert.equal((await memory.readCurrentScorecard(adapter))[0].snapshot_sha256,next.snapshot.sha256);
 assert.equal((await q("SELECT count(*)::int n FROM brain_council_ledger WHERE domain='entry'"))[0].n,2);
 assert.equal((await q("SELECT count(*)::int n FROM brain_council_ledger WHERE domain='scorecard'"))[0].n,2);
 await assert.rejects(q("INSERT INTO brain_council_ledger(id,member_id,lane,attempts,successes,rate,snapshot_sha256) VALUES(99,'ultron-builder','agentic',1,1,.6667,$1)",['0'.repeat(64)]),/foreign key/);
 await assert.rejects(q("UPDATE brain_council_ledger SET created_at=now()"),/append-only/);
 await assert.rejects(q("DELETE FROM brain_council_ledger"),/append-only/);
}
