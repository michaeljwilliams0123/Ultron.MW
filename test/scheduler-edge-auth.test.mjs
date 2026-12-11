import test from 'node:test';
import assert from 'node:assert/strict';
import { signSchedulerWake, verifySchedulerWake } from '../cloud/hatchable/lib/scheduler-edge-auth.js';
const secret='test-only-scheduler-secret-32-characters-plus';
const scheduledAt='2026-12-11T13:17:00.000Z';
const now=Date.parse('2026-12-11T13:17:15.000Z');
test('signed dispatch authenticates the immutable UTC slot',async()=>{
 const signed=await signSchedulerWake({secret,scheduledAt,now});
 const verified=await verifySchedulerWake({secret,body:signed,now:now+1000});
 assert.equal(verified.slotKey,'2026-12-11T13:00Z');
 assert.equal(verified.scheduledAt,scheduledAt);
});
test('wrong secret, mutated slot, extra fields and invalid MAC deny',async()=>{
 const body=await signSchedulerWake({secret,scheduledAt,now});
 for(const candidate of [
  {...body,scheduledAt:'2026-12-11T14:17:00.000Z'},
  {...body,mac:'0'.repeat(64)},
  {...body,objective:'arbitrary'},
  {...body,issuedAt:body.issuedAt+1}
 ]) assert.equal(await verifySchedulerWake({secret,body:candidate,now}),null);
 assert.equal(await verifySchedulerWake({secret:'x'.repeat(32),body,now}),null);
});
test('expired signatures and future or off-minute dispatch fail closed',async()=>{
 const body=await signSchedulerWake({secret,scheduledAt,now});
 assert.equal(await verifySchedulerWake({secret,body,now:now+61000}),null);
 assert.equal(await verifySchedulerWake({secret,body,now:now-6000}),null);
 assert.equal(await verifySchedulerWake({secret,body,now:Date.parse('2026-12-11T14:17:00.000Z')}),null);
 await assert.rejects(signSchedulerWake({secret,scheduledAt:'2026-12-11T13:18:00.000Z',now}));
 await assert.rejects(signSchedulerWake({secret,scheduledAt,now:Date.parse(scheduledAt)-1}));
 await assert.rejects(signSchedulerWake({secret,scheduledAt,now:Date.parse(scheduledAt)+901000}));
});
test('fresh retry is bound to the same slot and cannot authorize arbitrary work',async()=>{
 const a=await signSchedulerWake({secret,scheduledAt,now});
 const b=await signSchedulerWake({secret,scheduledAt,now:now+120000});
 assert.notEqual(a.mac,b.mac);
 assert.equal((await verifySchedulerWake({secret,body:b,now:now+120000})).slotKey,(await verifySchedulerWake({secret,body:a,now})).slotKey);
 assert.equal(await verifySchedulerWake({secret:'short',body:b,now:now+120000}),null);
});
