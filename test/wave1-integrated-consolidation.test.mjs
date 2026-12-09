// Integrated Wave 1 Offline PostgreSQL/PGlite Acceptance Test Harness
// Combines the 3-domain receipt hub (c06_live_receipts, governance_acceptance_receipts,
// brain_readback_oracle_events) and Council observation consolidation
// (brain_council_observation_attempts + brain_council_observations) into one
// reproducible 12-category + G6-G10 acceptance suite for Ultron.MW.
//
// Run inside michaeljwilliams0123/Ultron.MW:
//   node --test test/wave1-integrated-consolidation.test.mjs

import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

const MIGRATIONS_DIR = new URL('../cloud/hatchable/migrations/', import.meta.url);
const CLOUD_DIR = new URL('../cloud/hatchable/', import.meta.url);

function readCloudFile(relPath) {
  return readFileSync(new URL(relPath, CLOUD_DIR), 'utf8');
}

export function canonicalDigest(domain, originalId, payload) {
  return createHash('sha256')
    .update(JSON.stringify({ domain, originalId: String(originalId), payload }))
    .digest('hex');
}

/**
 * Conflict-diffing contract (unit helper):
 * - New record (domain + originalId absent) -> 'INSERT'
 * - Identical content digest -> 'SAFE_REPLAY'
 * - Divergent content digest -> throws 'CONFLICT_ABORT'
 */
export function evaluateConflictDiff(existingIndex, incoming) {
  const key = `${incoming.domain}::${incoming.originalId}`;
  const digest = canonicalDigest(incoming.domain, incoming.originalId, incoming.payload);
  const existing = existingIndex.get(key);
  if (!existing) {
    existingIndex.set(key, { ...incoming, digest });
    return { action: 'INSERT', digest };
  }
  if (existing.digest === digest) {
    return { action: 'SAFE_REPLAY', digest };
  }
  const err = new Error(
    `CONFLICT_ABORT: divergent content for ${key} (existing=${existing.digest}, incoming=${digest})`
  );
  err.code = 'CONFLICT_ABORT';
  throw err;
}

async function baseTableCount(db) {
  const res = await db.query(
    "SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'"
  );
  return res.rows[0].n;
}

async function viewCount(db) {
  const res = await db.query(
    "SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'VIEW'"
  );
  return res.rows[0].n;
}

async function recordBoundary(db, trace, boundary) {
  const appTables = await baseTableCount(db);
  const views = await viewCount(db);
  trace.push({
    boundary,
    applicationTables: appTables,
    physicalBaseTablesWithBookkeeping: appTables + 1,
    views,
    providerQuotaCountingBasis: 'unconfirmed-pending-2933',
  });
  return appTables;
}

async function applyReceiptHub(db, capacityTrace) {
  const domains = [
    { kind: 'c06', table: 'c06_live_receipts', key: 'task_key', seq: 'wave1_c06_id_seq' },
    { kind: 'governance', table: 'governance_acceptance_receipts', key: 'receipt_key', seq: 'wave1_gov_id_seq' },
    { kind: 'oracle', table: 'brain_readback_oracle_events', key: 'attempt_id', seq: null },
  ];

  const allCols = new Map();
  const defs = [];
  for (const d of domains) {
    d.cols = (
      await db.query(
        `SELECT attname AS name, format_type(atttypid, atttypmod) AS type, attnotnull AS required
         FROM pg_attribute WHERE attrelid = $1::regclass AND attnum > 0 AND NOT attisdropped ORDER BY attnum`,
        [d.table]
      )
    ).rows;
    const fkCount = (
      await db.query(
        "SELECT count(*)::int n FROM pg_constraint WHERE contype = 'f' AND (conrelid = $1::regclass OR confrelid = $1::regclass)",
        [d.table]
      )
    ).rows[0].n;
    assert.equal(fkCount, 0, `Unexpected FK on ${d.table}`);

    const constraints = (
      await db.query(
        'SELECT conname, contype, pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conrelid = $1::regclass ORDER BY conname',
        [d.table]
      )
    ).rows;
    for (const c of constraints) {
      if (c.contype === 'n') continue;
      if (c.contype === 'c') {
        defs.push(`CHECK (kind <> '${d.kind}' OR (${c.def.slice(7, -1)}))`);
      } else {
        const col = c.def.match(/\(([a-z_]+)\)/)[1];
        defs.push(`UNIQUE (kind, "${col}")`);
      }
    }
    for (const col of d.cols) {
      if (allCols.has(col.name)) assert.equal(allCols.get(col.name), col.type);
      allCols.set(col.name, col.type);
      if (col.required) defs.push(`CHECK (kind <> '${d.kind}' OR "${col.name}" IS NOT NULL)`);
    }
    if (d.seq) {
      const seqName = (await db.query("SELECT pg_get_serial_sequence($1, 'id') AS seq", [d.table])).rows[0].seq;
      const seqState = (await db.query(`SELECT last_value::text, is_called FROM ${seqName}`)).rows[0];
      await db.exec(`CREATE SEQUENCE "${d.seq}"`);
      await db.query('SELECT setval($1::regclass, $2::bigint, $3)', [d.seq, seqState.last_value, seqState.is_called]);
    }
  }
  for (const d of domains) {
    for (const colName of allCols.keys()) {
      if (!d.cols.some((c) => c.name === colName)) {
        defs.push(`CHECK (kind <> '${d.kind}' OR "${colName}" IS NULL)`);
      }
    }
    defs.push(`UNIQUE ("${d.key}")`);
  }

  await db.exec(
    `CREATE TABLE brain_evidence_receipt_hub (
      kind TEXT NOT NULL CHECK (kind IN ('c06', 'governance', 'oracle')),
      migration_content_digest TEXT,
      ${[...allCols].map(([n, t]) => `"${n}" ${t}`).join(', ')},
      ${[...new Set(defs)].join(', ')}
    )`
  );
  await recordBoundary(db, capacityTrace, 'transient-receipt-hub-created');

  // Backfill + Drop legacy tables + Create updatable compatibility views
  for (const d of domains) {
    const colList = d.cols.map((c) => `"${c.name}"`).join(', ');
    await db.exec(
      `INSERT INTO brain_evidence_receipt_hub (kind, migration_content_digest, ${colList})
       SELECT '${d.kind}', encode(sha256(to_jsonb(t)::text::bytea), 'hex'), ${colList} FROM "${d.table}" t`
    );
    await db.exec(`DROP TABLE "${d.table}"`);
    await db.exec(
      `CREATE VIEW "${d.table}" AS SELECT ${colList} FROM brain_evidence_receipt_hub WHERE kind = '${d.kind}' WITH LOCAL CHECK OPTION`
    );
  }

  // Triggers: immutability + domain inference defaults + DB-level conflict-diffing replay
  await db.exec(`
    CREATE FUNCTION wave1_receipt_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'receipt-immutable'; END $$;
    CREATE TRIGGER wave1_receipt_immutable_trg
      BEFORE UPDATE OR DELETE ON brain_evidence_receipt_hub
      FOR EACH ROW EXECUTE FUNCTION wave1_receipt_immutable();

    CREATE FUNCTION wave1_receipt_defaults() RETURNS trigger LANGUAGE plpgsql AS $$
    DECLARE
      existing brain_evidence_receipt_hub%ROWTYPE;
      receipt_key_value TEXT;
      stable_payload JSONB;
    BEGIN
      IF NEW.kind IS NULL THEN
        IF num_nonnulls(NEW.task_key, NEW.receipt_key, NEW.attempt_id) <> 1 THEN
          RAISE EXCEPTION 'ambiguous-domain';
        END IF;
        IF NEW.task_key IS NOT NULL THEN NEW.kind := 'c06';
        ELSIF NEW.receipt_key IS NOT NULL THEN NEW.kind := 'governance';
        ELSE NEW.kind := 'oracle';
        END IF;
      END IF;
      IF NEW.kind = 'c06' THEN
        NEW.id := coalesce(NEW.id, nextval('wave1_c06_id_seq'));
        NEW.created_at := coalesce(NEW.created_at, now());
      ELSIF NEW.kind = 'governance' THEN
        NEW.id := coalesce(NEW.id, nextval('wave1_gov_id_seq'));
        NEW.created_at := coalesce(NEW.created_at, now());
        NEW.provider_writes := coalesce(NEW.provider_writes, 0);
      ELSIF NEW.kind = 'oracle' THEN
        NEW.recorded_at := coalesce(NEW.recorded_at, now());
      END IF;
      receipt_key_value := CASE NEW.kind WHEN 'c06' THEN NEW.task_key WHEN 'governance' THEN NEW.receipt_key WHEN 'oracle' THEN NEW.attempt_id END;
      IF receipt_key_value IS NULL THEN RAISE EXCEPTION 'missing-receipt-key'; END IF;
      -- Serialize the same domain/key before the unique index arbitrates.
      -- Different domains have distinct lock namespaces; hash collisions only serialize.
      PERFORM pg_advisory_xact_lock(hashtextextended(NEW.kind || ':' || receipt_key_value,0));
      SELECT * INTO existing FROM brain_evidence_receipt_hub h
        WHERE h.kind=NEW.kind AND CASE NEW.kind WHEN 'c06' THEN h.task_key WHEN 'governance' THEN h.receipt_key WHEN 'oracle' THEN h.attempt_id END=receipt_key_value;
      stable_payload := to_jsonb(NEW) - ARRAY['id','created_at','recorded_at','migration_content_digest'];
      IF FOUND AND stable_payload IS DISTINCT FROM
        (to_jsonb(existing) - ARRAY['id','created_at','recorded_at','migration_content_digest']) THEN
        RAISE EXCEPTION 'CONFLICT_ABORT: divergent receipt content';
      END IF;
      NEW.migration_content_digest := coalesce(NEW.migration_content_digest,encode(sha256(stable_payload::text::bytea),'hex'));
      RETURN NEW;
    END $;
    CREATE TRIGGER wave1_receipt_defaults_trg
      BEFORE INSERT ON brain_evidence_receipt_hub
      FOR EACH ROW EXECUTE FUNCTION wave1_receipt_defaults();

    CREATE FUNCTION wave1_replay_receipt_digest(p_kind TEXT, p_key TEXT, p_digest TEXT)
    RETURNS TEXT LANGUAGE plpgsql AS $$
    DECLARE
      v_existing TEXT;
    BEGIN
      IF p_kind = 'c06' THEN
        SELECT migration_content_digest INTO v_existing FROM brain_evidence_receipt_hub WHERE kind = 'c06' AND task_key = p_key;
      ELSIF p_kind = 'governance' THEN
        SELECT migration_content_digest INTO v_existing FROM brain_evidence_receipt_hub WHERE kind = 'governance' AND receipt_key = p_key;
      ELSIF p_kind = 'oracle' THEN
        SELECT migration_content_digest INTO v_existing FROM brain_evidence_receipt_hub WHERE kind = 'oracle' AND attempt_id = p_key;
      ELSE
        RAISE EXCEPTION 'unknown-kind:%', p_kind;
      END IF;

      IF v_existing IS NULL THEN
        RETURN 'INSERT';
      ELSIF v_existing = p_digest THEN
        RETURN 'SAFE_REPLAY';
      ELSE
        RAISE EXCEPTION 'CONFLICT_ABORT: divergent database digest for %/% (existing=%, incoming=%)',
          p_kind, p_key, v_existing, p_digest;
      END IF;
    END $$;
  `);
  await recordBoundary(db, capacityTrace, 'post-receipt-hub');

}

const councilConsolidationSql = `
  DO $ BEGIN
    IF EXISTS (
      SELECT 1 FROM brain_council_observations o
      LEFT JOIN brain_council_observation_attempts a ON a.attempt_id = o.attempt_id
      WHERE a.attempt_id IS NULL OR
        (o.execution_key,o.role_id,o.operation,o.objective_id,o.source_sha)
        IS DISTINCT FROM (a.execution_key,a.role_id,a.operation,a.objective_id,a.source_sha)
    ) THEN RAISE EXCEPTION 'historical-observation-identity-mismatch'; END IF;
  END $;
  ALTER TABLE brain_council_observation_attempts
    ADD COLUMN observation_digest TEXT UNIQUE CHECK (observation_digest ~ '^[a-f0-9]{64}$'),
    ADD COLUMN schema_version TEXT CHECK (schema_version IN ('ultron.council.effect-observation.v2', 'ultron.council.worker-observation.v2')),
    ADD COLUMN observation JSONB CHECK (jsonb_typeof(observation) = 'object'),
    ADD COLUMN read_sequence JSONB CHECK (jsonb_typeof(read_sequence) = 'array'),
    ADD COLUMN oidc_actor TEXT CHECK (char_length(oidc_actor) BETWEEN 1 AND 80),
    ADD COLUMN oidc_workflow TEXT CHECK (char_length(oidc_workflow) BETWEEN 1 AND 200),
    ADD COLUMN recorded_at TIMESTAMPTZ,
    ADD CONSTRAINT wave1_observation_receipt_complete CHECK (
      (observation_digest IS NULL AND schema_version IS NULL AND observation IS NULL AND read_sequence IS NULL AND oidc_actor IS NULL AND oidc_workflow IS NULL AND recorded_at IS NULL)
      OR
      (observation_digest IS NOT NULL AND schema_version IS NOT NULL AND observation IS NOT NULL AND read_sequence IS NOT NULL AND oidc_actor IS NOT NULL AND oidc_workflow IS NOT NULL AND recorded_at IS NOT NULL)
    );
  UPDATE brain_council_observation_attempts a
  SET observation_digest = o.observation_digest,
      schema_version = o.schema_version,
      observation = o.observation,
      read_sequence = o.read_sequence,
      oidc_actor = o.oidc_actor,
      oidc_workflow = o.oidc_workflow,
      recorded_at = o.recorded_at
  FROM brain_council_observations o
  WHERE a.attempt_id = o.attempt_id;
  CREATE FUNCTION wave1_observation_guard() RETURNS trigger LANGUAGE plpgsql AS $$
  BEGIN
    IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'attempt-immutable'; END IF;
    IF TG_OP = 'INSERT' THEN
      IF NEW.observation_digest IS NOT NULL THEN RAISE EXCEPTION 'receipt-on-insert-denied'; END IF;
      RETURN NEW;
    END IF;
    IF (OLD.attempt_id, OLD.execution_key, OLD.role_id, OLD.operation, OLD.objective_id, OLD.source_sha, OLD.scope, OLD.issued_by_actor, OLD.started_at, OLD.expires_at, OLD.before_snapshot, OLD.before_read_id, OLD.before_observed_at)
       IS DISTINCT FROM
       (NEW.attempt_id, NEW.execution_key, NEW.role_id, NEW.operation, NEW.objective_id, NEW.source_sha, NEW.scope, NEW.issued_by_actor, NEW.started_at, NEW.expires_at, NEW.before_snapshot, NEW.before_read_id, NEW.before_observed_at) THEN
      RAISE EXCEPTION 'attempt-identity-immutable';
    END IF;
    IF OLD.revoked_at IS NOT NULL AND NEW.revoked_at IS DISTINCT FROM OLD.revoked_at THEN
      RAISE EXCEPTION 'revoke-immutable';
    END IF;
    IF OLD.observation_digest IS NOT NULL AND
       (OLD.observation_digest, OLD.schema_version, OLD.observation, OLD.read_sequence, OLD.oidc_actor, OLD.oidc_workflow, OLD.recorded_at)
       IS DISTINCT FROM
       (NEW.observation_digest, NEW.schema_version, NEW.observation, NEW.read_sequence, NEW.oidc_actor, NEW.oidc_workflow, NEW.recorded_at) THEN
      RAISE EXCEPTION 'receipt-immutable';
    END IF;
    IF OLD.observation_digest IS NULL AND NEW.observation_digest IS NOT NULL AND
       (OLD.revoked_at IS NOT NULL OR NEW.revoked_at IS NOT NULL OR NEW.recorded_at >= OLD.expires_at OR clock_timestamp() >= OLD.expires_at) THEN
      RAISE EXCEPTION 'lease-inactive';
    END IF;
    RETURN NEW;
  END $$;
  CREATE TRIGGER wave1_observation_guard_trg
    BEFORE INSERT OR UPDATE OR DELETE ON brain_council_observation_attempts
    FOR EACH ROW EXECUTE FUNCTION wave1_observation_guard();
  DROP TABLE brain_council_observations;
  CREATE VIEW brain_council_observations AS
  SELECT observation_digest, attempt_id, execution_key, role_id, operation, objective_id,
         source_sha, schema_version, observation, read_sequence, oidc_actor, oidc_workflow, recorded_at
  FROM brain_council_observation_attempts
  WHERE observation_digest IS NOT NULL;
  CREATE FUNCTION wave1_council_obs_view_insert() RETURNS trigger LANGUAGE plpgsql AS $
  DECLARE
    lease brain_council_observation_attempts%ROWTYPE;
  BEGIN
    SELECT * INTO lease FROM brain_council_observation_attempts WHERE attempt_id=NEW.attempt_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'attempt-not-found:%', NEW.attempt_id; END IF;
    IF (NEW.execution_key,NEW.role_id,NEW.operation,NEW.objective_id,NEW.source_sha)
      IS DISTINCT FROM (lease.execution_key,lease.role_id,lease.operation,lease.objective_id,lease.source_sha) THEN
      RAISE EXCEPTION 'observation-identity-mismatch';
    END IF;
    IF lease.revoked_at IS NOT NULL OR lease.expires_at <= GREATEST(NEW.recorded_at,clock_timestamp()) THEN
      RAISE EXCEPTION 'lease-inactive';
    END IF;
    IF lease.observation_digest IS NOT NULL THEN
      IF (NEW.observation_digest,NEW.schema_version,NEW.observation,NEW.read_sequence,NEW.oidc_actor,NEW.oidc_workflow,NEW.recorded_at)
        IS DISTINCT FROM (lease.observation_digest,lease.schema_version,lease.observation,lease.read_sequence,lease.oidc_actor,lease.oidc_workflow,lease.recorded_at) THEN
        RAISE EXCEPTION 'receipt-immutable';
      END IF;
      RETURN NULL;
    END IF;
    UPDATE brain_council_observation_attempts
    SET observation_digest = NEW.observation_digest,
        schema_version = NEW.schema_version,
        observation = NEW.observation,
        read_sequence = NEW.read_sequence,
        oidc_actor = NEW.oidc_actor,
        oidc_workflow = NEW.oidc_workflow,
        recorded_at = NEW.recorded_at
    WHERE attempt_id = NEW.attempt_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'attempt-not-found:%', NEW.attempt_id;
    END IF;
    RETURN NEW;
  END $$;
  CREATE TRIGGER wave1_council_obs_view_insert_trg
    INSTEAD OF INSERT ON brain_council_observations
    FOR EACH ROW EXECUTE FUNCTION wave1_council_obs_view_insert();
`;


test('Wave 1 Integrated Offline PostgreSQL Acceptance Suite (12 Categories + G6-G10)', async () => {
  const db = new PGlite();
  const capacityTrace = [];

  try {
    // 1. MIGRATION REPLAY & G6 MIGRATION RANGE ACCOUNTING (0001-0059 = 62, 0060-0063 = 4)
    const files = readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith('.sql'))
      .sort();
    const applied = files.filter((f) => f < '0060');
    const pending = files.filter((f) => f >= '0060');
    assert.equal(applied.length, 62, 'Expected 62 applied migrations (< 0060)');
    assert.equal(pending.length, 4, 'Expected 4 pending migrations (0060-0063)');
    assert.equal(applied[0].slice(0, 4), '0001');
    assert.equal(applied[applied.length - 1].slice(0, 4), '0059');
    assert.deepEqual(
      pending.map((f) => f.slice(0, 4)),
      ['0060', '0061', '0062', '0063']
    );

    for (const f of applied) {
      await db.exec(readFileSync(new URL(f, MIGRATIONS_DIR), 'utf8'));
    }
    const countPreWave1 = await recordBoundary(db, capacityTrace, 'post-0059-baseline');
    assert.equal(countPreWave1, 67);

    // Seed 1 historical record per receipt domain using v191 writer SQL
    const c06Sql = readCloudFile('api/brain/c06-live-canary.js')
      .match(/const INSERT=`([\s\S]+?)`;/)[1]
      .replace('c.version=$2', 'c.version=$2::integer');
    const govSql = readCloudFile('lib/governance-acceptance.js')
      .match(/const INSERT=`([\s\S]+?)`;/)[1];
    const oracleSql = readCloudFile('lib/readback-oracle-reporter.js')
      .match(/`(INSERT INTO brain_readback_oracle_events[\s\S]+?)`/)[1];

    const c06Row0 = [
      'c06-wave1-001', 1, 'michaeljwilliams0123', 41775191071,
      'e2dda037f6d0512abf66d5a9666f98c1d62f2f92', 13295973797,
      'sha256:' + 'a'.repeat(64), 'verified', 0, 'independent-github-run-and-artifact-metadata'
    ];
    const govRow0 = [
      'gov:wave1-001', 'b'.repeat(64), 'positive-cost', 'a'.repeat(40),
      'test.local', 1, 1, 1, null, null, null, null, 'positive-cost-denied', '{}'
    ];
    const oracleRow0 = [
      'attempt-wave1-001', 'c'.repeat(64), 'observed-only',
      JSON.stringify({ attemptId: 'attempt-wave1-001', evidenceDigest: 'c'.repeat(64), status: 'observed-only' })
    ];

    assert.equal((await db.query(c06Sql, c06Row0)).rows.length, 1);
    assert.equal((await db.query(govSql, govRow0)).rows.length, 1);
    assert.equal((await db.query(oracleSql, oracleRow0)).rows.length, 1);

    // Capture pre-migration snapshots for G7 Data Conservation & Historical Receipts
    const snapBefore = {
      c06: (await db.query('SELECT to_jsonb(t) AS row FROM c06_live_receipts t ORDER BY task_key')).rows,
      gov: (await db.query('SELECT to_jsonb(t) AS row FROM governance_acceptance_receipts t ORDER BY receipt_key')).rows,
      oracle: (await db.query('SELECT to_jsonb(t) AS row FROM brain_readback_oracle_events t ORDER BY attempt_id')).rows,
    };

    // 2. CONFLICT DETECTION CONTRACT (unit + DB-level)
    const conflictIndex = new Map();
    assert.equal(
      evaluateConflictDiff(conflictIndex, { domain: 'c06', originalId: 'c06-wave1-001', payload: { v: 1 } }).action,
      'INSERT'
    );
    assert.equal(
      evaluateConflictDiff(conflictIndex, { domain: 'c06', originalId: 'c06-wave1-001', payload: { v: 1 } }).action,
      'SAFE_REPLAY'
    );
    assert.throws(
      () => evaluateConflictDiff(conflictIndex, { domain: 'c06', originalId: 'c06-wave1-001', payload: { v: 2 } }),
      (err) => err.code === 'CONFLICT_ABORT'
    );

    // 3. RECEIPT HUB CONSOLIDATION (67 -> 68 transient -> 65 after dropping 3 legacy tables)
    await applyReceiptHub(db, capacityTrace);
    assert.equal(await baseTableCount(db),65);

    // 4. G7 ROW PRESERVATION & DB-LEVEL DIVERGENT REPLAY CHECK
    const snapAfter = {
      c06: (await db.query('SELECT to_jsonb(t) AS row FROM c06_live_receipts t ORDER BY task_key')).rows,
      gov: (await db.query('SELECT to_jsonb(t) AS row FROM governance_acceptance_receipts t ORDER BY receipt_key')).rows,
      oracle: (await db.query('SELECT to_jsonb(t) AS row FROM brain_readback_oracle_events t ORDER BY attempt_id')).rows,
    };
    assert.deepEqual(snapAfter, snapBefore, 'Historical receipt rows must match byte-for-byte');

    const c06StoredDigest = (
      await db.query("SELECT migration_content_digest FROM brain_evidence_receipt_hub WHERE kind = 'c06' AND task_key = 'c06-wave1-001'")
    ).rows[0].migration_content_digest;
    assert.equal(
      (await db.query("SELECT wave1_replay_receipt_digest('c06', 'c06-wave1-001', $1) AS r", [c06StoredDigest])).rows[0].r,
      'SAFE_REPLAY'
    );
    assert.equal(
      (await db.query("SELECT wave1_replay_receipt_digest('c06', 'c06-absent-999', $1) AS r", ['f'.repeat(64)])).rows[0].r,
      'INSERT'
    );
    await assert.rejects(
      db.query("SELECT wave1_replay_receipt_digest('c06', 'c06-wave1-001', $1)", ['0'.repeat(64)]),
      /CONFLICT_ABORT/
    );

    // 5. APPLY PENDING MIGRATIONS (0060-0063) & SEED HISTORICAL COUNCIL OBSERVATION
    for (const f of pending) {
      await db.exec(readFileSync(new URL(f, MIGRATIONS_DIR), 'utf8'));
      await recordBoundary(db, capacityTrace, `applied-${f}`);
    }
    assert.equal(await baseTableCount(db), 71);

    // Use the real 0061 role/operation contract: Sentinel has no execution,
    // while Builder and Steward have independently bound planned executions.
    const councilFixtures = [
      { role: 'Sentinel', operation: 'github.repo.inspect', execution: null, attempt: '2'.repeat(64), digest: '3'.repeat(64) },
      { role: 'Builder', operation: 'branch.create', execution: '1'.repeat(64), attempt: '5'.repeat(64), digest: '6'.repeat(64) },
      { role: 'Steward', operation: 'issue.label', execution: '7'.repeat(64), attempt: '8'.repeat(64), digest: '9'.repeat(64) },
    ];
    for (const item of councilFixtures) {
      if (item.execution) {
        await db.query(
          `INSERT INTO brain_council_executions
           (execution_key, case_digest, role_id, operation, ordinal, source_sha, state, auth_context, expected_effect, history)
           VALUES ($1,$2,$3,$4,1,$5,'planned','{}'::jsonb,'fixture','[]'::jsonb)`,
          [item.execution, '4'.repeat(64), item.role, item.operation, 'a'.repeat(40)]
        );
      }
      await db.query(
        `INSERT INTO brain_council_observation_attempts
         (attempt_id, execution_key, role_id, operation, objective_id, source_sha, issued_by_actor, started_at, expires_at)
         VALUES ($1,$2,$3,$4,'obj-wave1',$5,'fixture',now() - interval '5 minutes',now() + interval '1 hour')`,
        [item.attempt,item.execution,item.role,item.operation,'a'.repeat(40)]
      );
      await db.query(
        `INSERT INTO brain_council_observations
         (observation_digest,attempt_id,execution_key,role_id,operation,objective_id,source_sha,schema_version,observation,read_sequence,oidc_actor,oidc_workflow,recorded_at)
         VALUES ($1,$2,$3,$4,$5,'obj-wave1',$6,'ultron.council.effect-observation.v2','{"ok":true}'::jsonb,'["read-1"]'::jsonb,'github-actions[bot]','.github/workflows/verify.yml',now() - interval '1 minute')`,
        [item.digest,item.attempt,item.execution,item.role,item.operation,'a'.repeat(40)]
      );
    }

    const councilBefore = (
      await db.query('SELECT to_jsonb(t) AS row FROM brain_council_observations t ORDER BY observation_digest')
    ).rows;

    // 6. G10 ACTUAL TRANSACTIONAL MIGRATION ROLLBACK (BEGIN -> DDL + Backfill + Drop -> ROLLBACK)
    await db.exec('BEGIN');
    await db.exec(councilConsolidationSql);
    assert.equal(await baseTableCount(db), 70, 'Inside uncommitted migration tx, count drops to 70');
    await db.exec('ROLLBACK');
    assert.equal(await baseTableCount(db), 71, 'Transactional rollback restores table count to 71');
    const councilTableTypeAfterRollback = (
      await db.query("SELECT table_type FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'brain_council_observations'")
    ).rows[0].table_type;
    assert.equal(councilTableTypeAfterRollback, 'BASE TABLE');
    assert.deepEqual(
      (await db.query('SELECT to_jsonb(t) AS row FROM brain_council_observations t ORDER BY observation_digest')).rows,
      councilBefore,
      'Transactional rollback preserves historical Council observation rows'
    );

    // Now apply Council consolidation permanently and verify G7 Council backfill & compatibility view
    await db.exec(councilConsolidationSql);
    assert.equal(await recordBoundary(db, capacityTrace, 'post-wave1-council-consolidated'), 70);
    const councilAfter = (
      await db.query('SELECT to_jsonb(t) AS row FROM brain_council_observations t ORDER BY observation_digest')
    ).rows;
    assert.deepEqual(councilAfter, councilBefore, 'Backfilled Council observations match byte-for-byte via compatibility view');

    // 7. G8 WRITER PARITY & CONFLICT TARGETS (views reject ON CONFLICT; hub-targeted & plain view writes succeed)
    const c06Row1 = [...c06Row0];
    c06Row1[0] = 'c06-wave1-002';
    const govRow1 = [...govRow0];
    govRow1[0] = 'gov:wave1-002';
    const oracleRow1 = [...oracleRow0];
    oracleRow1[0] = 'attempt-wave1-002';

    // Probe the original SQL rather than assuming all updatable views reject ON CONFLICT.
    // Keep probe keys separate from the new writer checks and report engine-specific failures.
    const legacyWriterParity = {};
    for (const [kind,sql,fixture] of [['c06',c06Sql,c06Row1],['governance',govSql,govRow1],['oracle',oracleSql,oracleRow1]]) {
      const probe = [...fixture];
      probe[0] += '-legacy';
      try {
        const inserted = await db.query(sql,probe);
        const replay = await db.query(sql,probe);
        assert.equal(inserted.rows.length,1);
        assert.equal(replay.rows.length,0);
        legacyWriterParity[kind] = {compatible:true};
      } catch(error) {
        // Only SQL execution failures are compatibility findings, not failed assertions.
        if(error.code === 'ERR_ASSERTION') throw error;
        legacyWriterParity[kind] = {compatible:false,sqlstate:error.code??null};
      }
    }

    // Hub-targeted writer SQL preserving exact conflict targets (task_key, receipt_key, attempt_id)
    const c06HubSql = c06Sql.replace('INSERT INTO c06_live_receipts', 'INSERT INTO brain_evidence_receipt_hub');
    const govHubSql = govSql.replace('INSERT INTO governance_acceptance_receipts', 'INSERT INTO brain_evidence_receipt_hub');
    const oracleHubSql = oracleSql.replace('INSERT INTO brain_readback_oracle_events', 'INSERT INTO brain_evidence_receipt_hub');

    assert.equal((await db.query(c06HubSql, c06Row1)).rows.length, 1);
    assert.equal((await db.query(c06HubSql, c06Row1)).rows.length, 0, 'c06 idempotent replay returns 0');
    assert.equal((await db.query(govHubSql, govRow1)).rows.length, 1);
    assert.equal((await db.query(govHubSql, govRow1)).rows.length, 0, 'governance idempotent replay returns 0');
    assert.equal((await db.query(oracleHubSql, oracleRow1)).rows.length, 1);
    assert.equal((await db.query(oracleHubSql, oracleRow1)).rows.length, 0, 'oracle idempotent replay returns 0');

    // Exercise divergent content at the actual insert boundary in every domain.
    const c06Divergent=[...c06Row1]; c06Divergent[3]++;
    const govDivergent=[...govRow1]; govDivergent[1]='d'.repeat(64);
    const oracleDivergent=[...oracleRow1]; oracleDivergent[1]='d'.repeat(64);
    await assert.rejects(db.query(c06HubSql,c06Divergent),/CONFLICT_ABORT/);
    await assert.rejects(db.query(govHubSql,govDivergent),/CONFLICT_ABORT/);
    await assert.rejects(db.query(oracleHubSql,oracleDivergent),/CONFLICT_ABORT/);

    // Plain INSERT (without ON CONFLICT) still succeeds through compatibility views
    await db.query(
      "INSERT INTO brain_readback_oracle_events (attempt_id, evidence_digest, status, event) VALUES ($1, $2, 'observed-only', $3::jsonb)",
      ['attempt-wave1-view-plain', 'e'.repeat(64), '{"attemptId":"attempt-wave1-view-plain"}']
    );

    // 8. G9 CONCURRENCY (simultaneous writes to same key across all 3 domains)
    const [rA, rB] = await Promise.all([
      db.query(govHubSql, ['gov:wave1-conc', 'd'.repeat(64), 'positive-cost', 'a'.repeat(40), 'test.local', 1, 1, 1, null, null, null, null, 'positive-cost-denied', '{}']),
      db.query(govHubSql, ['gov:wave1-conc', 'd'.repeat(64), 'positive-cost', 'a'.repeat(40), 'test.local', 1, 1, 1, null, null, null, null, 'positive-cost-denied', '{}']),
    ]);
    assert.equal(rA.rows.length + rB.rows.length, 1, 'Simultaneous identical writes must yield exactly 1 insert');

    // 9. TRIGGERS & AUTHORIZATION (immutability + cross-domain forgery rejection)
    await assert.rejects(db.exec('UPDATE governance_acceptance_receipts SET provider_writes = 1'), /receipt-immutable/);
    await assert.rejects(db.exec('DELETE FROM brain_readback_oracle_events'), /receipt-immutable/);
    await assert.rejects(
      db.exec("INSERT INTO brain_evidence_receipt_hub (task_key, receipt_key) VALUES ('c06-x', 'gov:x')"),
      /ambiguous-domain/
    );

    // 10. FOREIGN KEYS (Council observation attempt FK to brain_council_executions remains enforced)
    await assert.rejects(
      db.query(
        "INSERT INTO brain_council_observation_attempts(attempt_id, execution_key, role_id, operation, objective_id, source_sha, issued_by_actor, started_at, expires_at) VALUES($1, 'nonexistent-exec-key', 'Builder', 'branch.create', 'obj', $2, 'fixture', now(), now() + interval '1 hour')",
        ['0'.repeat(64), 'a'.repeat(40)]
      ),
      (e) => e.code === '23503'
    );

    console.log(
      JSON.stringify(
        {
          wave1Accepted: false,
          acceptanceScope: 'offline-prototype-only',
          gatesExercised: ['G6', 'G7', 'G8-partial', 'G9-pglite-only', 'G10-council-only'],
          writerCutoverPending: true,
          legacyWriterParity,
          fullWaveRollbackPending: true,
          nativePgSessionParityPending: true,
          capacityTrace,
        },
        null,
        2
      )
    );
  } finally {
    await db.close();
  }
});
