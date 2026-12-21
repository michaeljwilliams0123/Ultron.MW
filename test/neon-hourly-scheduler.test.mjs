import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runNeonHour} from '../cloudflare/edge-shield/src/neon-hourly.mjs';

const time = Date.parse('2026-12-20T06:17:00.000Z');
const sha = 'b'.repeat(40);
const github = {ok:true, source:'github-api', mainSha:sha, repository:'michaeljwilliams0123/Ultron.MW'};
function scenario(change={}) {
  const calls=[];
  const events=[];
  let connections=0, reads=0;
  const env={ENVIRONMENT:'production',NEON_SCHEDULER_WRITER:{connectionString:'fixture'},
    NEON_SCHEDULER_EPOCH:'11',NEON_SCHEDULER_PROFILE:'16',ULTRON_SCHEDULER_TARGET:'neon'};
  const read=async()=>{reads++;return change.read?.(reads)??github};
  async function open() {
    const connection=++connections;
    return {
      async query(sql,params) {
        calls.push(sql);
        if(sql.includes('claim_hour'))return {rows:[{claim:change.claim??{
          task:11,observed:21,sha,councilKey:'council-hourly-2026122006',
          at:new Date(time+2300).toISOString(),slot:'2026-12-20T06:00Z'
        }}]};
        if(sql.includes('finish_hour')) {
          events.push(JSON.parse(params.at(-1)));
          return {rows:[{done:change.finish??true}]};
        }
        if(sql.includes('verify_hour')) {
          assert.equal(connection,2);
          return {rows:[{verified:change.verify??true}]};
        }
        if(sql==='COMMIT'&&change.lost)throw Error('simulated-lost-ack');
        return {rows:[]};
      },async end(){}
    };
  }
  const run=()=>runNeonHour(change.time??time,{...env,...change.env},read,open,()=>change.now??time+2800);
  return {run,calls,events,reads:()=>reads};
}
test('only a currently due natural slot and explicit native writer can enter',async()=>{
  const options=[{now:time-1},{now:time+900001},{time:time+1},{time:time-3600000},
    ...[{ENVIRONMENT:'preview'},{ULTRON_SCHEDULER_TARGET:'standby'},
      {NEON_SCHEDULER_WRITER:undefined,NEON_CANARY_WRITER:{connectionString:'canary'}},
      {NEON_SCHEDULER_EPOCH:'10'},{NEON_SCHEDULER_EPOCH:'11x'},{NEON_SCHEDULER_PROFILE:'0'}].map(env=>({env}))];
  for(const change of options) {
    const v=scenario(change);
    await assert.rejects(v.run);
    assert.equal(v.calls.length,0);assert.equal(v.reads(),0);
  }
});
test('source drift and authentication failure never reach the database',async()=>{
  for(const result of [{ok:false},{...github,source:'fixture'},{...github,repository:'other'},
     {...github,mainSha:'b'.repeat(39)},{...github,mainSha:'d'.repeat(40)}]) {
    const v=scenario({read:n=>n===1?github:result});
    await assert.rejects(v.run);assert.equal(v.calls.length,0);
  }
});
test('one bounded transaction produces an advisory Council receipt and uncached confirmation',async()=>{
  const s=scenario();await s.run();
  assert.equal(s.reads(),2);
  assert.equal(s.calls.filter(x=>x==='COMMIT').length,1);
  assert.equal(s.events[0].promotion_gate.eligibleForExecution,false);
  assert.equal(s.events[0].promotion_gate.eligibleForProtectedPromotion,false);
  const [r]=s.events[0].assessment_receipts;
  assert.equal(r.role,'verifier');assert.equal(r.creditCost,0);assert.equal(r.paidFallback,false);
  assert.equal(r.sourceSha,sha);assert.deepEqual(r.taskReceiptIds,[21]);
  assert.equal(s.calls.at(-1).includes('verify_hour'),true);
});
test('claim and control mismatches roll back without a done receipt',async()=>{
  for(const change of [{claim:{task:1,sha}},{finish:false}]){
    const s=scenario(change);await assert.rejects(s.run);
    assert.equal(s.calls.at(-1),'ROLLBACK');assert.ok(!s.calls.includes('COMMIT'));
  }
});
test('lost acknowledgment reconciles by read only and never repeats admission',async()=>{
  for(const verified of [true,false]){
    const s=scenario({lost:true,verify:verified});
    if(verified)await s.run();else await assert.rejects(s.run,/reconcile/);
    assert.equal(s.calls.filter(x=>x.includes('claim_hour')).length,1);
    assert.equal(s.calls.filter(x=>x.includes('verify_hour')).length,1);
  }
});
test('release proof retains the six-hour schedule and the native branch has no automatic standby fallback',()=>{
  const src=readFileSync(new URL('../cloudflare/edge-shield/src/index.ts',import.meta.url),'utf8');
  assert.match(src,/runNeonHour\(/);assert.match(src,/hatchable-rollback/);assert.match(src,/0 \*\/6 \* \* \*/);
  const config=readFileSync(new URL('../cloudflare/edge-shield/wrangler.toml',import.meta.url),'utf8');
  assert.match(config,/crons = \["0 \*\/6 \* \* \*",\s*"17 \* \* \* \*"\]/);
});

test('Cloudflare scheduled seconds map only the configured UTC minute to its exact Neon fire',async()=>{
  const {schedulerFire}=await import('../cloudflare/edge-shield/src/neon-hourly.mjs');
  for(const offset of [0,1,6000,59999]){
    const stamp=time+offset;
    const fire=schedulerFire(stamp,stamp+1);
    assert.equal(fire,time);
    const s=scenario({time:fire,now:stamp+1});await s.run();
    assert.equal(s.calls.filter(x=>x.includes('claim_hour')).length,1);
    assert.equal(s.calls.filter(x=>x.includes('verify_hour')).length,1);
  }
  for(const stamp of [time-1,time+60000,time+3600000,time+0.5,NaN,Infinity,'0',null])
    assert.throws(()=>schedulerFire(stamp,time+120000));
  assert.throws(()=>schedulerFire(time+6000,time+5999));
  assert.throws(()=>schedulerFire(time+6000,time+900001));
  assert.equal(schedulerFire(time+6000,time+900000),time);
  const src=readFileSync(new URL('../cloudflare/edge-shield/src/index.ts',import.meta.url),'utf8');
  assert.match(src,/runNeonHour\(schedulerFire\(c\.scheduledTime\), env/);
});
