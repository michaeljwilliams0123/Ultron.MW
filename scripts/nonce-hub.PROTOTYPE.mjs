// Isolated PGlite prototype: consolidate 4 nonce/challenge tables into 1 typed hub (#725).
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';

const BASE_TABLES_SQL = `SELECT count(*)::int AS c FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE' AND table_name<>'__hatchable_migrations'`;

async function run() {
  const db = new PGlite();
  const dir = fileURLToPath(new URL('../cloud/hatchable/migrations/', import.meta.url));
  const files = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
  for (const f of files) await db.exec(readFileSync(resolve(dir, f), 'utf8'));

  const before = (await db.query(BASE_TABLES_SQL)).rows[0].c;
  assert.equal(before, 73, `Expected 73 tables before consolidation, got ${before}`);

  // Seed prerequisite passkey + 4 historical nonce/challenge rows
  const sha = 'a'.repeat(40);
  const sha256 = 'b'.repeat(64);
  const fp = 'c'.repeat(64);
  await db.query(`INSERT INTO brain_authority_grants(grant_id,objective_id,actor,operation,resource,policy_sha,expires_at) VALUES ('grant-seed-01','obj-seed-01','owner','passkey.enroll','owner:passkey',$1,now()+interval '1 day')`, [fp]);
  await db.query(`INSERT INTO brain_owner_passkeys(credential_id,public_key_spki,label,enrollment_key,enrollment_fingerprint,enrolled_grant_id) VALUES ('cred_seed_0000000000001',$1,'seed','enroll-seed-01',$2,'grant-seed-01')`, ['K'.repeat(90), fp]);
  await db.query(`INSERT INTO brain_github_approval_nonces(nonce,operation,target_resource,approval_timestamp,expires_at) VALUES ('gh-seed-1','pr.merge','Ultron.MW#1',now(),now()+interval '5 minutes')`);
  await db.query(`INSERT INTO brain_release_dispatch_nonces(nonce) VALUES ('rd-seed-1')`);
  await db.query(`INSERT INTO brain_release_dispatch_windows(source_sha,window_id) VALUES ($1, 1001)`, [sha]);
  await db.query(`INSERT INTO brain_standing_policy_challenges(policy_id,policy_sha256,credential_id,policy_version,stop_version,expires_at) VALUES ('srp-seed-0001',$1,'cred_seed_0000000000001',1,1,clock_timestamp()+interval '4 minutes')`, [sha256]);

  // Consolidate 4 -> 1 typed hub + 4 backward-compatible read views
  await db.exec(`
    CREATE TABLE prototype_nonce_hub (
      domain TEXT NOT NULL CHECK (domain IN ('github_approval','release_dispatch','release_window','standing_policy')),
      nonce_key TEXT NOT NULL,
      operation TEXT,
      target_resource TEXT,
      approval_timestamp TIMESTAMPTZ,
      source_sha CHAR(40) CHECK (source_sha IS NULL OR source_sha ~ '^[a-f0-9]{40}$'),
      window_id BIGINT,
      policy_sha256 CHAR(64) CHECK (policy_sha256 IS NULL OR policy_sha256 ~ '^[a-f0-9]{64}$'),
      credential_id TEXT REFERENCES brain_owner_passkeys(credential_id),
      policy_version INTEGER CHECK (policy_version IS NULL OR policy_version > 0),
      stop_version BIGINT CHECK (stop_version IS NULL OR stop_version > 0),
      created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
      expires_at TIMESTAMPTZ,
      consumed_at TIMESTAMPTZ,
      used_at TIMESTAMPTZ,
      PRIMARY KEY (domain, nonce_key),
      CHECK (domain <> 'github_approval' OR (operation IS NOT NULL AND target_resource IS NOT NULL AND approval_timestamp IS NOT NULL AND expires_at IS NOT NULL)),
      CHECK (domain <> 'release_window' OR (source_sha IS NOT NULL AND window_id IS NOT NULL)),
      CHECK (domain <> 'standing_policy' OR (nonce_key ~ '^srp-[a-z0-9-]{8,64}$' AND policy_sha256 IS NOT NULL AND credential_id IS NOT NULL AND policy_version IS NOT NULL AND stop_version IS NOT NULL AND expires_at > created_at AND expires_at <= created_at + interval '5 minutes 1 second'))
    );
    CREATE UNIQUE INDEX prototype_nonce_hub_sp_sha_uidx ON prototype_nonce_hub(policy_sha256) WHERE domain = 'standing_policy';
    CREATE INDEX prototype_nonce_hub_expiry_idx ON prototype_nonce_hub(domain, expires_at) WHERE used_at IS NULL;

    INSERT INTO prototype_nonce_hub(domain,nonce_key,operation,target_resource,approval_timestamp,expires_at,consumed_at)
      SELECT 'github_approval',nonce,operation,target_resource,approval_timestamp,expires_at,consumed_at FROM brain_github_approval_nonces;
    INSERT INTO prototype_nonce_hub(domain,nonce_key,created_at)
      SELECT 'release_dispatch',nonce,created_at FROM brain_release_dispatch_nonces;
    INSERT INTO prototype_nonce_hub(domain,nonce_key,source_sha,window_id,created_at)
      SELECT 'release_window',source_sha||':'||window_id::text,source_sha,window_id,created_at FROM brain_release_dispatch_windows;
    INSERT INTO prototype_nonce_hub(domain,nonce_key,policy_sha256,credential_id,policy_version,stop_version,created_at,expires_at,used_at)
      SELECT 'standing_policy',policy_id,policy_sha256,credential_id,policy_version,stop_version,created_at,expires_at,used_at FROM brain_standing_policy_challenges;

    DROP TABLE brain_github_approval_nonces, brain_release_dispatch_nonces, brain_release_dispatch_windows, brain_standing_policy_challenges;

    CREATE VIEW brain_github_approval_nonces AS
      SELECT nonce_key AS nonce, operation, target_resource, approval_timestamp, expires_at, consumed_at
      FROM prototype_nonce_hub WHERE domain = 'github_approval';
    CREATE VIEW brain_release_dispatch_nonces AS
      SELECT nonce_key AS nonce, created_at FROM prototype_nonce_hub WHERE domain = 'release_dispatch';
    CREATE VIEW brain_release_dispatch_windows AS
      SELECT source_sha, window_id, created_at FROM prototype_nonce_hub WHERE domain = 'release_window';
    CREATE VIEW brain_standing_policy_challenges AS
      SELECT nonce_key AS policy_id, policy_sha256, credential_id, policy_version, stop_version, created_at, expires_at, used_at
      FROM prototype_nonce_hub WHERE domain = 'standing_policy';
  `);

  const after = (await db.query(BASE_TABLES_SQL)).rows[0].c;
  assert.equal(after, 70, `Expected 70 tables after 4->1 consolidation, got ${after}`);

  // 1-4. Legacy view historical readback
  assert.equal((await db.query('SELECT nonce FROM brain_github_approval_nonces')).rows[0].nonce, 'gh-seed-1');
  assert.equal((await db.query('SELECT nonce FROM brain_release_dispatch_nonces')).rows[0].nonce, 'rd-seed-1');
  assert.equal(Number((await db.query('SELECT window_id FROM brain_release_dispatch_windows')).rows[0].window_id), 1001);
  assert.equal((await db.query('SELECT policy_id FROM brain_standing_policy_challenges')).rows[0].policy_id, 'srp-seed-0001');

  // 5-6. Replay denial on github_approval & release_dispatch
  await assert.rejects(() => db.query(`INSERT INTO prototype_nonce_hub(domain,nonce_key,operation,target_resource,approval_timestamp,expires_at) VALUES ('github_approval','gh-seed-1','pr.merge','Ultron.MW#1',now(),now()+interval '5 minutes')`), { code: '23505' });
  await assert.rejects(() => db.query(`INSERT INTO prototype_nonce_hub(domain,nonce_key) VALUES ('release_dispatch','rd-seed-1')`), { code: '23505' });

  // 7-8. Release window uniqueness & source_sha check
  await assert.rejects(() => db.query(`INSERT INTO prototype_nonce_hub(domain,nonce_key,source_sha,window_id) VALUES ('release_window',$1,1001)`, [`${sha}:1001`, sha]).catch((e) => { throw e; }));
  await assert.rejects(() => db.query(`INSERT INTO prototype_nonce_hub(domain,nonce_key,source_sha,window_id) VALUES ('release_window','${sha}:1001','${sha}',1001)`), { code: '23505' });
  await assert.rejects(() => db.query(`INSERT INTO prototype_nonce_hub(domain,nonce_key,source_sha,window_id) VALUES ('release_window','bad:1','not-a-sha',1)`), { code: '23514' });

  // 9-12. Standing policy challenge: duplicate sha, >5m1s expiry, bad FK, and single-use consumption
  await assert.rejects(() => db.query(`INSERT INTO prototype_nonce_hub(domain,nonce_key,policy_sha256,credential_id,policy_version,stop_version,expires_at) VALUES ('standing_policy','srp-new-0002',$1,'cred_seed_0000000000001',2,1,clock_timestamp()+interval '4 minutes')`, [sha256]), { code: '23505' });
  await assert.rejects(() => db.query(`INSERT INTO prototype_nonce_hub(domain,nonce_key,policy_sha256,credential_id,policy_version,stop_version,expires_at) VALUES ('standing_policy','srp-new-0003',$1,'cred_seed_0000000000001',2,1,clock_timestamp()+interval '10 minutes')`, ['d'.repeat(64)]), { code: '23514' });
  await assert.rejects(() => db.query(`INSERT INTO prototype_nonce_hub(domain,nonce_key,policy_sha256,credential_id,policy_version,stop_version,expires_at) VALUES ('standing_policy','srp-new-0004',$1,'cred_missing_00000001',2,1,clock_timestamp()+interval '4 minutes')`, ['e'.repeat(64)]), { code: '23503' });

  const firstUse = await db.query(`UPDATE prototype_nonce_hub SET used_at=clock_timestamp() WHERE domain='standing_policy' AND nonce_key='srp-seed-0001' AND used_at IS NULL RETURNING nonce_key`);
  assert.equal(firstUse.rowCount, 1);
  const replayUse = await db.query(`UPDATE prototype_nonce_hub SET used_at=clock_timestamp() WHERE domain='standing_policy' AND nonce_key='srp-seed-0001' AND used_at IS NULL RETURNING nonce_key`);
  assert.equal(replayUse.rowCount, 0);

  console.log(JSON.stringify({ ok: true, before, after, reduction: before - after, assertions: 12 }));
  await db.close();
}

run().catch((err) => { console.error(err); process.exit(1); });
