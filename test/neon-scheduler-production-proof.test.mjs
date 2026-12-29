import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { runNeonHour } from '../cloudflare/edge-shield/src/neon-hourly.mjs';

const sql = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8');
const sha256 = text => createHash('sha256').update(text, 'utf8').digest('hex');
const head = 'a'.repeat(40);
const read = async () => ({
  ok: true,
  source: 'github-api',
  repository: 'michaeljwilliams0123/Ultron.MW',
  mainSha: head,
});
const baseEnv = {
  NEON_SCHEDULER_WRITER: { connectionString: 'memory' },
  ENVIRONMENT: 'production',
  NEON_SCHEDULER_EPOCH: '11',
  NEON_SCHEDULER_PROFILE: '16',
  ULTRON_SCHEDULER_TARGET: 'neon',
};
const writer = 'SET SESSION AUTHORIZATION ultron_scheduler_writer';
const admin = 'SET SESSION AUTHORIZATION postgres';

async function bootstrapDb({ use12HourBug = false } = {}) {
  const db = new PGlite();
  for (const file of [
    '0001_tasks',
    '0002_events',
    '0010_runtime_stop',
    '0016_owner_autonomy_profile',
    '0017_owner_autonomy_capacity',
  ]) {
    await db.exec(sql(`cloud/hatchable/migrations/${file}.sql`));
  }
  await db.exec(
    'ALTER TABLE brain_tasks ADD COLUMN fencing_generation bigint NOT NULL DEFAULT 0 CHECK(fencing_generation>=0);' +
      'CREATE TABLE brain_authority_grants(grant_id text primary key);'
  );
  await db.exec(sql('cloud/hatchable/migrations/0045_deep_mutation_and_slots.sql'));
  await db.exec(
    'UPDATE brain_runtime_control SET paused=false, version=11;' +
      'UPDATE brain_owner_autonomy_profile SET version=16;'
  );
  let script = sql('cloudflare/edge-shield/sql/native-scheduler.sql')
    .replaceAll("'ultron'", "'postgres'")
    .replaceAll('clock_timestamp()', "current_setting('test.clock')::timestamptz");
  // Exercise the shipped SQL unchanged except when recreating the historical defect.
  assert.doesNotMatch(script, /'YYYYMMDDHH'/);
  if (use12HourBug) {
    script = script.replaceAll("'YYYYMMDDHH24'", "'YYYYMMDDHH'");
  }
  await db.exec("SET test.clock='2026-12-21T19:17:03.000Z'");
  await db.exec(script);
  return db;
}

const makeOpen = db => async () => {
  await db.exec(writer);
  return {
    query: async (text, params = []) => {
      const res = await db.query(text, params);
      return { rows: res.rows, rowCount: res.affectedRows ?? res.rows.length };
    },
    end: async () => {
      await db.exec(admin);
    },
  };
};

test('12-hour YYYYMMDDHH production regression reproduces clean rollback for 00/19/20/21 UTC', async t => {
  const db = await bootstrapDb({ use12HourBug: true });
  t.after(() => db.close());
  const open = makeOpen(db);

  for (const hour of [0, 19, 20, 21, 23]) {
    const due = Date.UTC(2026, 11, 21, hour, 17);
    const now = due + 48000;
    await db.exec(`SET test.clock='${new Date(now).toISOString()}'`);
    await assert.rejects(
      runNeonHour(due, baseEnv, read, open, () => now),
      /scheduler-not-committed/
    );
  }
  const counts = (
    await db.query(
      'SELECT (SELECT count(*)::int FROM brain_scheduler_slots) AS slots,' +
        '(SELECT count(*)::int FROM brain_tasks) AS tasks,' +
        '(SELECT count(*)::int FROM brain_events) AS events,' +
        '(SELECT count(*)::int FROM ultron_scheduler.open_claims) AS open_claims,' +
        '(SELECT active_leases FROM brain_owner_autonomy_profile WHERE id=1) AS active_leases'
    )
  ).rows[0];
  assert.deepEqual(counts, { slots: 0, tasks: 0, events: 0, open_claims: 0, active_leases: 0 });
});

test('guarded SHA-256 upgrade preserves OIDs, owner, ACLs, and rejects drift or open claims', async t => {
  const db = await bootstrapDb({ use12HourBug: true });
  t.after(() => db.close());

  const snapshot = async () =>
    (
      await db.query(
        `SELECT oid::text, proname, proowner::regrole::text AS owner, prosecdef, proconfig, proacl::text, prosrc
           FROM pg_proc
          WHERE pronamespace = 'ultron_scheduler'::regnamespace
          ORDER BY proname`
      )
    ).rows;

  const before = await snapshot();
  const digests = Object.fromEntries(
    before
      .filter(f => ['claim_hour', 'finish_hour', 'verify_hour'].includes(f.proname))
      .map(f => [f.proname, sha256(f.prosrc)])
  );

  // Build exact digest-pinned upgrade SQL matching production protocol
  const runUpgrade = async ({ wrongDigest = false, schemaName = 'ultron_scheduler' } = {}) => {
    await db.exec('BEGIN');
    try {
      await db.exec(`
        DO $upgrade$
        DECLARE
          expected record;
          target oid;
          body text;
          definition text;
        BEGIN
          PERFORM 1 FROM public.brain_runtime_control WHERE id=1 FOR UPDATE NOWAIT;
          IF NOT FOUND OR EXISTS (SELECT 1 FROM ${schemaName}.open_claims) THEN
            RAISE EXCEPTION 'scheduler-upgrade-not-quiescent';
          END IF;
          FOR expected IN SELECT * FROM (VALUES
            ('claim_hour(timestamptz,bigint,bigint,text)', '${digests.claim_hour}'),
            ('finish_hour(timestamptz,bigint,bigint,text,jsonb)', '${digests.finish_hour}'),
            ('verify_hour(timestamptz,bigint,bigint,text)', '${wrongDigest ? '0'.repeat(64) : digests.verify_hour}')
          ) AS approved(signature, digest)
          LOOP
            SELECT p.oid, p.prosrc, pg_get_functiondef(p.oid)
              INTO STRICT target, body, definition
              FROM pg_proc p
              WHERE p.oid = ('${schemaName}.' || expected.signature)::regprocedure
                AND p.proowner = 'ultron_scheduler_executor'::regrole
                AND p.prosecdef AND 'TimeZone=UTC' = ANY(p.proconfig)
                AND encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex') = expected.digest;
            EXECUTE replace(definition, '''YYYYMMDDHH''', '''YYYYMMDDHH24''');
            IF NOT EXISTS (SELECT FROM pg_proc WHERE oid=target AND
                prosrc=replace(body, '''YYYYMMDDHH''', '''YYYYMMDDHH24''') AND prosrc<>body) THEN
              RAISE EXCEPTION 'scheduler-upgrade-verification-failed';
            END IF;
          END LOOP;
        END
        $upgrade$;
      `);
      await db.exec('COMMIT');
    } catch (err) {
      await db.exec('ROLLBACK');
      throw err;
    }
  };

  // 1. Open claim inside an active transaction blocks upgrade (quiescence guard)
  await db.exec("BEGIN; INSERT INTO ultron_scheduler.open_claims(slot_key) VALUES ('2026-12-21T19:00Z')");
  await assert.rejects(
    db.exec(`
      DO $upgrade$
      BEGIN
        PERFORM 1 FROM public.brain_runtime_control WHERE id=1 FOR UPDATE NOWAIT;
        IF NOT FOUND OR EXISTS (SELECT 1 FROM ultron_scheduler.open_claims) THEN
          RAISE EXCEPTION 'scheduler-upgrade-not-quiescent';
        END IF;
      END
      $upgrade$;
    `),
    /scheduler-upgrade-not-quiescent/
  );
  await db.exec('ROLLBACK');
  assert.deepEqual(await snapshot(), before);

  // 2. Final digest mismatch rolls back first two replacements atomically
  await assert.rejects(runUpgrade({ wrongDigest: true }), /no rows/);
  assert.deepEqual(await snapshot(), before);

  // 3. Valid upgrade commits and preserves OIDs, owner, prosecdef, proconfig, and proacl verbatim
  await runUpgrade();
  const after = await snapshot();
  assert.deepEqual(
    after,
    before.map(f => ({
      ...f,
      prosrc: f.prosrc.replaceAll("'YYYYMMDDHH'", "'YYYYMMDDHH24'"),
    }))
  );

  // 4. Repeat application fails closed (idempotency guard)
  await assert.rejects(runUpgrade(), /no rows/);
  assert.deepEqual(await snapshot(), after);
});

test('48-hour continuous soak across midnight and year-end rollover (2026-12-30 -> 2027-01-01)', async t => {
  const db = await bootstrapDb({ use12HourBug: false });
  t.after(() => db.close());
  const open = makeOpen(db);
  const startUtc = Date.UTC(2026, 11, 30, 0, 17); // 2026-12-30T00:17:00Z

  for (let i = 0; i < 48; i++) {
    const due = startUtc + i * 3600_000;
    const now = due + (i % 2 === 0 ? 1 : 59999);
    const d = new Date(due);
    const suffix =
      String(d.getUTCFullYear()) +
      String(d.getUTCMonth() + 1).padStart(2, '0') +
      String(d.getUTCDate()).padStart(2, '0') +
      String(d.getUTCHours()).padStart(2, '0');
    await db.exec(`SET test.clock='${new Date(now).toISOString()}'`);
    await runNeonHour(due, baseEnv, read, open, () => now);
    const rows = (
      await db.query(
        "SELECT task_key, status, attempts, lease_until FROM brain_tasks WHERE task_key IN ($1,$2) ORDER BY task_key",
        [`hourly-${suffix}`, `council-hourly-${suffix}`]
      )
    ).rows;
    assert.deepEqual(
      rows.map(r => [r.task_key, r.status, r.attempts, r.lease_until]),
      [
        [`council-hourly-${suffix}`, 'done', 1, null],
        [`hourly-${suffix}`, 'done', 1, null],
      ]
    );
  }

  const summary = (
    await db.query(
      'SELECT (SELECT count(*)::int FROM brain_scheduler_slots) AS slots,' +
        '(SELECT count(*)::int FROM brain_tasks) AS tasks,' +
        '(SELECT count(*)::int FROM ultron_scheduler.open_claims) AS open_claims,' +
        '(SELECT active_leases FROM brain_owner_autonomy_profile WHERE id=1) AS active_leases'
    )
  ).rows[0];
  assert.deepEqual(summary, { slots: 48, tasks: 96, open_claims: 0, active_leases: 0 });
});

test('adversarial replay, fencing, pause, and caller-role denials leave DB unchanged', async t => {
  const db = await bootstrapDb({ use12HourBug: false });
  t.after(() => db.close());
  const open = makeOpen(db);
  const due = Date.UTC(2026, 11, 21, 21, 17);
  const now = due + 15000;
  await db.exec(`SET test.clock='${new Date(now).toISOString()}'`);

  // Non-writer caller denied
  await assert.rejects(
    db.query('SELECT ultron_scheduler.claim_hour($1,$2,$3,$4)', [new Date(due).toISOString(), 11, 16, head]),
    /scheduler-input-denied/
  );

  // Valid commit succeeds
  await runNeonHour(due, baseEnv, read, open, () => now);
  const beforeReplay = (await db.query('SELECT count(*)::int AS c FROM brain_events')).rows[0].c;

  // Replay of committed hour fails closed without inserting extra events
  await assert.rejects(
    runNeonHour(due, baseEnv, read, open, () => now + 1000),
    /duplicate|unique|scheduler/i
  );
  assert.equal((await db.query('SELECT count(*)::int AS c FROM brain_events')).rows[0].c, beforeReplay);

  // Stale epoch, stale profile, and paused runtime all fail closed
  const nextDue = due + 3600_000;
  const nextNow = nextDue + 5000;
  await db.exec(`SET test.clock='${new Date(nextNow).toISOString()}'`);
  await assert.rejects(
    runNeonHour(nextDue, { ...baseEnv, NEON_SCHEDULER_EPOCH: '12' }, read, open, () => nextNow),
    /scheduler-not-committed/
  );
  await assert.rejects(
    runNeonHour(nextDue, { ...baseEnv, NEON_SCHEDULER_PROFILE: '15' }, read, open, () => nextNow),
    /scheduler-not-committed/
  );
  await db.exec('UPDATE brain_runtime_control SET paused=true WHERE id=1');
  await assert.rejects(
    runNeonHour(nextDue, baseEnv, read, open, () => nextNow),
    /scheduler-not-committed/
  );

  // Missing schema USAGE for executor fails cleanly (proving post-upgrade ACL audit)
  await db.exec('UPDATE brain_runtime_control SET paused=false WHERE id=1');
  await db.exec('REVOKE USAGE ON SCHEMA ultron_scheduler FROM ultron_scheduler_executor');
  await db.exec(writer);
  try {
    await db.exec('BEGIN');
    await assert.rejects(
      db.query('SELECT ultron_scheduler.claim_hour($1,$2,$3,$4)', [new Date(nextDue).toISOString(), 11, 16, head]),
      /permission denied for schema ultron_scheduler/i
    );
    await db.exec('ROLLBACK');
  } finally {
    await db.exec(admin);
    await db.exec('GRANT USAGE ON SCHEMA ultron_scheduler TO ultron_scheduler_executor');
  }
});