import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
import {runNeonHour} from '../cloudflare/edge-shield/src/neon-hourly.mjs';

const sql=file=>readFileSync(new URL('../'+file,import.meta.url),'utf8');
const when='2026-12-20T06:17:00.000Z';
const fire=Date.parse(when);
const head='d'.repeat(40);
const read=async()=>({ok:true,source:'github-api',repository:'michaeljwilliams0123/Ultron.MW',mainSha:head});
const env={NEON_SCHEDULER_WRITER:{connectionString:'memory'},ENVIRONMENT:'production',
  NEON_SCHEDULER_EPOCH:'11',NEON_SCHEDULER_PROFILE:'16',ULTRON_SCHEDULER_TARGET:'neon'};
const writer='SET SESSION AUTHORIZATION ultron_scheduler_writer';
// PGlite keeps the last simulated user across RESET SESSION AUTHORIZATION.
const reset='SET SESSION AUTHORIZATION postgres';

test('single-writer transaction on isolated PostgreSQL with the real owner capacity trigger',async t=>{
  const db=new PGlite();
  t.after(()=>db.close());
  const one=async(q,params=[])=>(await db.query(q,params)).rows[0];
  for(const file of ['0001_tasks','0002_events','0010_runtime_stop','0016_owner_autonomy_profile','0017_owner_autonomy_capacity']){
    await db.exec(sql('cloud/hatchable/migrations/'+file+'.sql'));
  }
  await db.exec("ALTER TABLE brain_tasks ADD COLUMN fencing_generation bigint NOT NULL DEFAULT 0 CHECK(fencing_generation>=0); CREATE TABLE brain_authority_grants(grant_id text primary key)");
  await db.exec(sql('cloud/hatchable/migrations/0045_deep_mutation_and_slots.sql'));
  await db.exec("UPDATE brain_runtime_control SET paused=true,version=10; UPDATE brain_owner_autonomy_profile SET version=16; INSERT INTO brain_tasks(task_key,objective) VALUES ('historical','repo.inspect')");
  // PGlite starts in postgres. Freeze both database clocks in the in-memory copy only.
  const script=sql('cloudflare/edge-shield/sql/native-scheduler.sql')
    .replaceAll("'ultron'","'postgres'")
    .replaceAll('clock_timestamp()', "current_setting('test.clock')::timestamptz");
  await db.exec("SET test.clock='2026-12-20T06:17:03.123456Z'");
  await db.exec(script);
  const args=[when,11,16,head];
  const claim='SELECT ultron_scheduler.claim_hour($1,$2,$3,$4) AS claim';
  const verify='SELECT ultron_scheduler.verify_hour($1,$2,$3,$4) AS verified';
  const start=()=>db.exec(writer);
  const stop=()=>db.exec(reset);
  async function clean(){
    assert.deepEqual(await one('SELECT (select count(*)::int from brain_tasks) tasks,(select count(*)::int from brain_events) events,(select count(*)::int from brain_scheduler_slots) slots,active_leases FROM brain_owner_autonomy_profile'),
      {tasks:1,events:0,slots:0,active_leases:0});
  }
  await t.test('writer has no login, direct writes, or permission to bypass the guard',async()=>{
    assert.equal((await one("SELECT rolcanlogin FROM pg_roles WHERE rolname='ultron_scheduler_writer'")).rolcanlogin,false);
    await assert.rejects(one(claim,args),/scheduler-input-denied/);
    await start();
    await assert.rejects(db.exec('UPDATE public.brain_runtime_control SET paused=false'),/permission denied/);
    await assert.rejects(db.exec("INSERT INTO public.brain_tasks(task_key,objective) VALUES('bypass','repo.inspect')"),/permission denied/);
    await assert.rejects(one(claim,args),/scheduler-fenced/);
    await stop();await clean();
  });
  await db.exec('UPDATE brain_runtime_control SET version=11,paused=false');
  await t.test('an autocommitted claim cannot strand leases or a pending slot', async () => {
    await start();
    try {
      await assert.rejects(one(claim, args), /scheduler-incomplete-pair/);
    } finally {
      await stop();
    }
    await clean();
  });
  await t.test('reject stale versions, wrong hour, missing capability and capacity exhaustion',async()=>{
    await start();
    await assert.rejects(one(claim,[when,12,16,head]),/scheduler-fenced/);
    await assert.rejects(one(claim,[when,11,15,head]),/scheduler-profile-denied/);
    await assert.rejects(one(claim,['2026-12-20T05:17:00Z',11,16,head]),/outside-window/);
    await stop();
    await db.exec("UPDATE brain_owner_autonomy_profile SET allowed_operations='[\"repo.inspect\"]'");
    await start();await assert.rejects(one(claim,args),/profile-denied/);await stop();
    await db.exec("UPDATE brain_owner_autonomy_profile SET allowed_operations='[\"repo.inspect\",\"plan.create\"]',limits='{\"maxConcurrent\":1}'");
    await start();await assert.rejects(one(claim,args),/no rows/);await stop();
    await db.exec("UPDATE brain_owner_autonomy_profile SET limits='{\"maxConcurrent\":4}'");
    await clean();
  });
  let rejectReview=false,dropAck=false,error;
  function open(){
    return start().then(()=>({
      async query(q,p=[]){
        if(rejectReview && q.includes('finish_hour')){
          const review=JSON.parse(p.at(-1));review.assessment_receipts[0].creditCost=1;
          p[p.length-1]=JSON.stringify(review);
        }
        try {
          const r=await db.query(q,p);
          if(q==='COMMIT'&&dropAck)throw Error('lost-reply');
          return r;
        } catch(e){error=e;throw e}
      },
      end:stop
    }));
  }
  const run=()=>runNeonHour(fire,env,read,open,()=>fire+3124);
  await t.test('paid review aborts both tasks, their receipts and both leases',async()=>{
    rejectReview=true;await assert.rejects(run,/not-committed/);rejectReview=false;
    assert.match(error.message,/assessment-denied/);await clean();
  });
  await t.test('one natural pair survives a lost response, duplicate admission is denied',async()=>{
    dropAck=true;
    try {await run()} catch(e){throw error??e}
    dropAck=false;
    assert.match(error.message,/lost-reply/);
    await assert.rejects(run,/not-committed/);
    assert.match(error.message,/duplicate key/);
    assert.deepEqual(await one("SELECT (select count(*)::int from brain_tasks where status='done') tasks,(select count(*)::int from brain_events where event_type='observed') observations,(select count(*)::int from brain_events where event_type='council-assessment') assessments,(select count(*)::int from brain_scheduler_slots where completion_status='done') slots,active_leases from brain_owner_autonomy_profile"),{tasks:2,observations:2,assessments:1,slots:1,active_leases:0});
    assert.equal((await one("SELECT status FROM brain_tasks WHERE task_key='historical'")).status,'queued');
    await start();assert.equal((await one(verify,args)).verified,true);await stop();
  });
  await t.test('rollback fence blocks new work while the committed receipt remains readable',async()=>{
    await db.exec('UPDATE brain_runtime_control SET paused=true,version=12');
    await start();await assert.rejects(one(claim,args),/scheduler-fenced/);
    assert.equal((await one(verify,args)).verified,true);await stop();
    await db.exec("INSERT INTO brain_events(task_id,event_type,details) SELECT task_id,event_type,details FROM brain_events WHERE event_type='council-assessment'");
    await start();assert.equal((await one(verify,args)).verified,false);await stop();
  });
  await t.test('the Worker and PostgreSQL agree on all 24 UTC task keys, including the 19:17 rollback',async()=>{
    await db.exec('UPDATE brain_runtime_control SET paused=false,version=13');
    const nextEnv={...env,NEON_SCHEDULER_EPOCH:'13'};
    for (let hour=0;hour<24;hour++) {
      const due=Date.UTC(2026,11,21,hour,17);
      const now=due+50836;
      const suffix='20261221'+String(hour).padStart(2,'0');
      await db.exec(`SET test.clock='${new Date(now).toISOString()}'`);
      await runNeonHour(due,nextEnv,read,open,()=>now);
      const {rows}=await db.query("SELECT task_key FROM brain_tasks WHERE task_key IN ($1,$2) AND status='done' AND attempts=1 AND lease_until IS NULL ORDER BY task_key",
        ['hourly-'+suffix,'council-hourly-'+suffix]);
      assert.deepEqual(rows.map(r=>r.task_key),['council-hourly-'+suffix,'hourly-'+suffix]);
    }
    assert.equal((await one('SELECT active_leases FROM brain_owner_autonomy_profile')).active_leases,0);
    assert.equal((await one('SELECT count(*)::int AS claims FROM ultron_scheduler.open_claims')).claims,0);
  });
});

test('upgrade replaces only the three pinned scheduler bodies and preserves grants',async t=>{
  const db=new PGlite();
  t.after(()=>db.close());
  for (const file of ['0001_tasks','0002_events','0010_runtime_stop','0016_owner_autonomy_profile','0017_owner_autonomy_capacity']) {
    await db.exec(sql('cloud/hatchable/migrations/'+file+'.sql'));
  }
  await db.exec("ALTER TABLE brain_tasks ADD COLUMN fencing_generation bigint NOT NULL DEFAULT 0 CHECK(fencing_generation>=0); CREATE TABLE brain_authority_grants(grant_id text primary key)");
  await db.exec(sql('cloud/hatchable/migrations/0045_deep_mutation_and_slots.sql'));
  const current=sql('cloudflare/edge-shield/sql/native-scheduler.sql');
  await db.exec(current.replaceAll("'YYYYMMDDHH24'","'YYYYMMDDHH'"));
  const upgrade=sql('cloudflare/edge-shield/sql/upgrade-scheduler-utc.sql')
    .replace("current_database() <> 'ultron'","current_database() <> 'postgres'");
  const snapshot=async()=> (await db.query(`SELECT oid,proname,proowner,proacl::text,proconfig,prosecdef,prosrc
    FROM pg_proc WHERE pronamespace='ultron_scheduler'::regnamespace ORDER BY proname`)).rows;
  const before=await snapshot();
  assert.equal(before.length,5);
  await db.exec(writer);
  await assert.rejects(db.exec(upgrade),/scheduler-upgrade-maintainer-required/);
  await db.exec('ROLLBACK');
  await db.exec(reset);
  assert.deepEqual(await snapshot(),before);
  // A stale final fingerprint must roll back the first two replacements as well.
  await assert.rejects(db.exec(upgrade.replace('9f516064','00000000')),/no rows/);
  await db.exec('ROLLBACK');
  assert.deepEqual(await snapshot(),before);
  await db.exec(upgrade);
  const after=await snapshot();
  assert.deepEqual(after,before.map(fn=>({...fn,prosrc:fn.prosrc.replaceAll("'YYYYMMDDHH'","'YYYYMMDDHH24'")})));
  for (const fn of after) assert.ok(current.includes(fn.prosrc),fn.proname);
  await assert.rejects(db.exec(upgrade),/no rows/);
  await db.exec('ROLLBACK');
  assert.deepEqual(await snapshot(),after);
});
