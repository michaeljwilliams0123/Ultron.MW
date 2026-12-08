-- #677: Server-leased, OIDC-authenticated Council observation receipts (B1-B4).
-- Reuses brain_council_executions for Builder/Steward effect observations.
-- Observations are append-only evidence only; they confer no execution or merge authority.

CREATE TABLE IF NOT EXISTS brain_council_observation_attempts (
 attempt_id TEXT PRIMARY KEY CHECK (attempt_id ~ '^[a-f0-9]{64}$'),
 execution_key TEXT REFERENCES brain_council_executions(execution_key) ON DELETE RESTRICT,
 role_id TEXT NOT NULL CHECK (role_id IN ('Builder','Steward','Sentinel')),
 operation TEXT NOT NULL CHECK (operation IN ('branch.create','issue.label','github.repo.inspect')),
 objective_id TEXT NOT NULL CHECK (objective_id ~ '^[A-Za-z0-9._:-]{3,80}$'),
 source_sha TEXT NOT NULL CHECK (source_sha ~ '^[a-f0-9]{40}$'),
 scope JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(scope) = 'object'),
 issued_by_actor TEXT NOT NULL CHECK (char_length(issued_by_actor) BETWEEN 1 AND 80),
 started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 expires_at TIMESTAMPTZ NOT NULL,
 revoked_at TIMESTAMPTZ,
 before_snapshot JSONB CHECK (before_snapshot IS NULL OR jsonb_typeof(before_snapshot) = 'object'),
 before_read_id TEXT CHECK (before_read_id IS NULL OR before_read_id ~ '^[a-f0-9]{64}$'),
 before_observed_at TIMESTAMPTZ,
 CHECK (expires_at > started_at),
 CHECK (
  (role_id = 'Sentinel' AND operation = 'github.repo.inspect' AND execution_key IS NULL)
  OR (role_id IN ('Builder','Steward') AND operation IN ('branch.create','issue.label') AND execution_key IS NOT NULL)
 )
);

CREATE INDEX IF NOT EXISTS brain_council_observation_attempts_open
 ON brain_council_observation_attempts(expires_at DESC)
 WHERE revoked_at IS NULL;

CREATE TABLE IF NOT EXISTS brain_council_observations (
 observation_digest TEXT PRIMARY KEY CHECK (observation_digest ~ '^[a-f0-9]{64}$'),
 attempt_id TEXT NOT NULL UNIQUE REFERENCES brain_council_observation_attempts(attempt_id) ON DELETE RESTRICT,
 execution_key TEXT REFERENCES brain_council_executions(execution_key) ON DELETE RESTRICT,
 role_id TEXT NOT NULL CHECK (role_id IN ('Builder','Steward','Sentinel')),
 operation TEXT NOT NULL CHECK (operation IN ('branch.create','issue.label','github.repo.inspect')),
 objective_id TEXT NOT NULL CHECK (objective_id ~ '^[A-Za-z0-9._:-]{3,80}$'),
 source_sha TEXT NOT NULL CHECK (source_sha ~ '^[a-f0-9]{40}$'),
 schema_version TEXT NOT NULL CHECK (schema_version IN (
  'ultron.council.effect-observation.v2',
  'ultron.council.worker-observation.v2'
 )),
 observation JSONB NOT NULL CHECK (jsonb_typeof(observation) = 'object'),
 read_sequence JSONB NOT NULL CHECK (jsonb_typeof(read_sequence) = 'array'),
 oidc_actor TEXT NOT NULL CHECK (char_length(oidc_actor) BETWEEN 1 AND 80),
 oidc_workflow TEXT NOT NULL CHECK (char_length(oidc_workflow) BETWEEN 1 AND 200),
 recorded_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS brain_council_observations_by_objective
 ON brain_council_observations(objective_id, role_id, recorded_at DESC);

CREATE OR REPLACE FUNCTION brain_council_observations_append_only() RETURNS trigger AS $$
BEGIN
 RAISE EXCEPTION 'council-observations-append-only';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS brain_council_observations_append_only_trg ON brain_council_observations;
CREATE TRIGGER brain_council_observations_append_only_trg
 BEFORE UPDATE OR DELETE ON brain_council_observations
 FOR EACH ROW EXECUTE FUNCTION brain_council_observations_append_only();
