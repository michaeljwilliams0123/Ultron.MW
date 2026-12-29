-- Additive, idempotent Neon Postgres migration scaffolding Ultron's
-- continuous information-tunneling, absorption, and multi-lane router state.
-- Target: branch br-damp-glade-ardsqhti, database ultron.
-- Safety: IF NOT EXISTS only; backward-compatible with active Cloudflare Workers.

BEGIN;

CREATE TABLE IF NOT EXISTS public.brain_tunnel_ingests (
  idempotency_key      text PRIMARY KEY,
  correlation_id       text NOT NULL,
  source               text NOT NULL,
  channel              text NOT NULL,
  event_type           text NOT NULL,
  source_id            text,
  authority            text NOT NULL CHECK (authority IN ('owner_explicit', 'live_provider', 'saved_policy', 'inferred_memory')),
  authority_rank       smallint NOT NULL CHECK (authority_rank BETWEEN 1 AND 4),
  risk_tier            text NOT NULL CHECK (risk_tier IN ('tier0_read', 'tier1_docs', 'tier2_runtime', 'tier3_privileged')),
  lane                 text NOT NULL,
  status               text NOT NULL CHECK (status IN (
    'DISCOVERED', 'CLAIMED', 'EXECUTING', 'VERIFYING', 'VERIFIED',
    'RECONCILE_REQUIRED', 'BLOCKED_OWNER', 'BLOCKED_QUOTA',
    'BLOCKED_POLICY', 'NO_NEW_ACTION', 'FAILED'
  )),
  estimated_cost_usd   numeric(10, 4) NOT NULL DEFAULT 0 CHECK (estimated_cost_usd >= 0),
  estimated_bw_mb      numeric(10, 4) NOT NULL DEFAULT 0 CHECK (estimated_bw_mb >= 0),
  payload              jsonb NOT NULL DEFAULT '{}'::jsonb,
  observed_at          timestamptz NOT NULL DEFAULT NOW(),
  updated_at           timestamptz NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_brain_tunnel_ingests_dispatch
  ON public.brain_tunnel_ingests (status, lane, observed_at)
  WHERE status IN ('DISCOVERED', 'RECONCILE_REQUIRED');

CREATE TABLE IF NOT EXISTS public.brain_router_dispatch_leases (
  idempotency_key      text PRIMARY KEY REFERENCES public.brain_tunnel_ingests(idempotency_key) ON DELETE RESTRICT,
  fencing_token        bigserial NOT NULL,
  owner_worker         text NOT NULL,
  claimed_at           timestamptz NOT NULL DEFAULT NOW(),
  lease_expires_at     timestamptz NOT NULL,
  UNIQUE (fencing_token)
);

CREATE TABLE IF NOT EXISTS public.brain_absorption_index (
  topic_key            text PRIMARY KEY,
  authority            text NOT NULL CHECK (authority IN ('owner_explicit', 'live_provider', 'saved_policy', 'inferred_memory')),
  authority_rank       smallint NOT NULL CHECK (authority_rank BETWEEN 1 AND 4),
  summary              text NOT NULL,
  source_id            text,
  evidence_digest      text NOT NULL REFERENCES public.brain_tunnel_ingests(idempotency_key) ON DELETE RESTRICT,
  observed_at          timestamptz NOT NULL DEFAULT NOW(),
  updated_at           timestamptz NOT NULL DEFAULT NOW()
);

COMMIT;
