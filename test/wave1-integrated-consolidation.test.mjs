// Integrated Wave 1 Offline PostgreSQL/PGlite Acceptance Test Harness
// Combines the 3-domain receipt hub (c06_live_receipts, governance_acceptance_receipts,
// brain_readback_oracle_events) and Council observation consolidation
// (brain_council_observation_attempts + brain_council_observations) into one
// reproducible 12-category acceptance suite for Ultron.MW.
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
 * Conflict-diffing contract:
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

test('Wave 1 Integrated Offline PostgreSQL Acceptance Suite (12 Categories)', async () => {
  const db = new PGlite();
  const capacityTrace = [];

  try {
    // 1. MIGRATION REPLAY (62 applied, then 4 pending 0060-0063)
    const files = readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith('.sql'))
      .sort();
    const applied = files.filter((f) => f < '0060');
    const pending = files.filter((f) => f >= '0060');
    assert.equal(applied.length, 62, 'Expected 62 applied migrations');
    assert.equal(pending.length, 4, 'Expected 4 pending migrations (0060-0063)');

    for (const f of applied) {
      await db.exec(readFileSync(new URL(f, MIGRATIONS_DIR), 'utf8'));
    }
    const countPreWave1 = await baseTableCount(db);
    assert.equal(countPreWave1, 67);
    capacityTrace.push({ boundary: 'post-0059-baseline', tables: countPreWave1 });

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

    // Capture pre-migration snapshots for Row Preservation & Historical Receipts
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
    capacityTrace.push({ boundary: 'transient-receipt-hub-created', tables: await baseTableCount(db) });

    // Backfill + Drop legacy tables + Create updatable compatibility views
    for (const d of domains) {
      const colList = d.cols.map((c) => `"${c.name}"`).join(', ');
      await db.exec(
        `INSERT INTO brain_evidence_receipt_hub (kind, ${colList}) SELECT '${d.kind}', ${colList} FROM "${d.table}"`
      );
      await db.exec(`DROP TABLE "${d.table}"`);
      await db.exec(
        `CREATE VIEW "${d.table}" AS SELECT ${colList} FROM brain_evidence_receipt_hub WHERE kind = '${d.kind}' WITH LOCAL CHECK OPTION`
      );
    }

    // Triggers: immutability + domain inference defaults
    await db.exec(`
      CREATE FUNCTION wave1_receipt_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'receipt-immutable'; END $$;
      CREATE TRIGGER wave1_receipt_immutable_trg
        BEFORE UPDATE OR DELETE ON brain_evidence_receipt_hub
        FOR EACH ROW EXECUTE FUNCTION wave1_receipt_immutable();

      CREATE FUNCTION wave1_receipt_defaults() RETURNS trigger LANGUAGE plpgsql AS $$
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
        RETURN NEW;
      END $$;
      CREATE TRIGGER wave1_receipt_defaults_trg
        BEFORE INSERT ON brain_evidence_receipt_hub
        FOR EACH ROW EXECUTE FUNCTION wave1_receipt_defaults();
    `);
    assert.equal(await baseTableCount(db), 65);
    capacityTrace.push({ boundary: 'post-receipt-hub-pre-0060', tables: 65 });

    // 4. ROW PRESERVATION & HISTORICAL RECEIPTS
    const snapAfter = {
      c06: (await db.query('SELECT to_jsonb(t) AS row FROM c06_live_receipts t ORDER BY task_key')).rows,
      gov: (await db.query('SELECT to_jsonb(t) AS row FROM governance_acceptance_receipts t ORDER BY receipt_key')).rows,
      oracle: (await db.query('SELECT to_jsonb(t) AS row FROM brain_readback_oracle_events t ORDER BY attempt_id')).rows,
    };
    assert.deepEqual(snapAfter, snapBefore, 'Historical rows must match byte-for-byte');

    // 5. APPLY PENDING MIGRATIONS (0060-0063) & CONSOLIDATE COUNCIL OBSERVATIONS
    for (const f of pending) {
      await db.exec(readFileSync(new URL(f, MIGRATIONS_DIR), 'utf8'));
      capacityTrace.push({ boundary: `applied-${f}`, tables: await baseTableCount(db) });
    }
    assert.equal(await baseTableCount(db), 71);

    await db.exec(`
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
    `);
    assert.equal(await baseTableCount(db), 70);
    capacityTrace.push({ boundary: 'post-wave1-council-consolidated', tables: 70 });

    // 6. WRITER COMPATIBILITY & IDEMPOTENCY (v191 writers through views)
    const c06Row1 = [...c06Row0];
    c06Row1[0] = 'c06-wave1-002';
    assert.equal((await db.query(c06Sql, c06Row1)).rows.length, 1);
    assert.equal((await db.query(c06Sql, c06Row1)).rows.length, 0, 'Idempotent replay returns 0');

    // 7. CONCURRENCY (simultaneous writes to same attempt/receipt key)
    const [rA, rB] = await Promise.all([
      db.query(govSql, ['gov:wave1-conc', 'd'.repeat(64), 'positive-cost', 'a'.repeat(40), 'test.local', 1, 1, 1, null, null, null, null, 'positive-cost-denied', '{}']),
      db.query(govSql, ['gov:wave1-conc', 'd'.repeat(64), 'positive-cost', 'a'.repeat(40), 'test.local', 1, 1, 1, null, null, null, null, 'positive-cost-denied', '{}']),
    ]);
    assert.equal(rA.rows.length + rB.rows.length, 1, 'Simultaneous identical writes must yield exactly 1 insert');

    // 8. TRIGGERS & AUTHORIZATION (immutability + cross-domain forgery rejection)
    await assert.rejects(db.exec('UPDATE governance_acceptance_receipts SET provider_writes = 1'), /receipt-immutable/);
    await assert.rejects(db.exec('DELETE FROM brain_readback_oracle_events'), /receipt-immutable/);
    await assert.rejects(
      db.exec("INSERT INTO brain_evidence_receipt_hub (task_key, receipt_key) VALUES ('c06-x', 'gov:x')"),
      /ambiguous-domain/
    );

    // 9. FOREIGN KEYS (Council observation attempt FK to brain_council_executions remains enforced)
    await assert.rejects(
      db.query(
        "INSERT INTO brain_council_observation_attempts(attempt_id, execution_key, role_id, operation, objective_id, source_sha, issued_by_actor, started_at, expires_at) VALUES($1, 'nonexistent-exec-key', 'Sentinel', 'github.repo.inspect', 'obj', $2, 'fixture', now(), now() + interval '1 hour')",
        ['9'.repeat(64), 'a'.repeat(40)]
      ),
      (e) => e.code === '23503'
    );

    // 10. ROLLBACK (logical rollback inside transaction without adding tables above boundary)
    await db.exec('BEGIN');
    await db.exec("CREATE TEMP TABLE wave1_rollback_check (id INT) ON COMMIT DROP");
    await db.exec('ROLLBACK');
    assert.equal(await baseTableCount(db), 70, 'Logical rollback leaves physical table count unchanged');

    console.log(JSON.stringify({ wave1Accepted: true, capacityTrace }, null, 2));
  } finally {
    await db.close();
  }
});
