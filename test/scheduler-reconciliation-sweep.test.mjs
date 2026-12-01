import test from 'node:test';
import assert from 'node:assert/strict';
import {reconcileRecentNaturalSlots} from '../cloud/hatchable/lib/scheduler-slot-reconciliation.js';
const valid={slot_key:'2026-11-28T19:00Z',classification:'scheduled',repo_status:'done',council_status:'done',repo_source:'github-api',repo_repository:'michaeljwilliams0123/Ultron.MW',repo_admissions:1,council_admissions:1,authentic_repo_admissions:1,authentic_council_admissions:1,observed_repo_receipts:1,observed_council_receipts:1,council_assessments:1,free_council_assessments:1,distinct_council_roles:1,verifier_assessments:1};
test('lost completion acknowledgement: next tick reconciles recent durable receipts without task replay',async()=>{
 const pending=new Map([[valid.slot_key,valid],['2026-11-28T20:00Z',{...valid,slot_key:'2026-11-28T20:00Z',authentic_repo_admissions:0}]]);
 const db={async query(sql,params){
  if(sql.includes('SELECT s.slot_key')){assert.equal(params[0],null);assert.match(sql,/interval '2 hours'/);return {rows:[...pending.values()]};}
  if(sql.includes('UPDATE brain_scheduler_slots')){assert.equal(params[1],'done');assert.match(sql,/completion_status='pending'/);pending.delete(params[0]);return {rows:[{slot_key:params[0]}]};}
  throw Error('unexpected query');
 }};
 assert.equal((await reconcileRecentNaturalSlots({db,sweep:true})).completed,1);
 assert.equal(pending.has(valid.slot_key),false);
 assert.equal(pending.size,1);
 assert.equal((await reconcileRecentNaturalSlots({db,sweep:true})).completed,0);
});
