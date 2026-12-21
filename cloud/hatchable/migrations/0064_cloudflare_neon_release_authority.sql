-- 0064_cloudflare_neon_release_authority.sql
-- Unblocks #757 RELEASE_AUTHORITY_BLOCKED by expanding Hatchable-only CHECK
-- constraints on the three PostgreSQL release-authority tables so Cloudflare
-- Worker targets (e.g. cf-edge-shield-<version-uuid>) and project identifier
-- 'cloudflare:ultron-edge-shield' can be recorded alongside retained legacy
-- Hatchable history (Disable-and-Retain policy, 2026-12-15).
--
-- Security invariants preserved verbatim:
--   - max_cost_usd = 0 ($0 incremental spend ceiling)
--   - max_releases BETWEEN 1 AND 100
--   - branch_ref = 'refs/heads/main'
--   - environment = 'production'
--   - repository = 'michaeljwilliams0123/Ultron.MW' (id 1424939667)
--   - independent_readback = true
--   - UNIQUE (grant_id) + FK RESTRICT to brain_authority_grants
--   - UNIQUE (jti) single-use replay rejection on brain_autonomous_release_claims
--   - UNIQUE (target, source_sha, artifact_digest) on brain_deployment_release_receipts
--   - Zero rows inserted or modified; no legacy records deleted.

ALTER TABLE public.brain_standing_release_policies
  DROP CONSTRAINT IF EXISTS brain_standing_release_policies_project_id_check,
  ADD CONSTRAINT brain_standing_release_policies_project_id_check
    CHECK (project_id IN ('proj_A6GCXRSKizko', 'cloudflare:ultron-edge-shield'));

ALTER TABLE public.brain_autonomous_release_claims
  DROP CONSTRAINT IF EXISTS brain_autonomous_release_claims_project_id_check,
  ADD CONSTRAINT brain_autonomous_release_claims_project_id_check
    CHECK (project_id IN ('proj_A6GCXRSKizko', 'cloudflare:ultron-edge-shield')),
  DROP CONSTRAINT IF EXISTS brain_autonomous_release_claims_target_check,
  ADD CONSTRAINT brain_autonomous_release_claims_target_check
    CHECK (
      target ~ '^hatchable-v[1-9][0-9]{0,8}$'
      OR target ~ '^cf-edge-shield-[a-f0-9-]{8,64}$'
    );

ALTER TABLE public.brain_deployment_release_receipts
  DROP CONSTRAINT IF EXISTS brain_deployment_release_receipts_target_check,
  ADD CONSTRAINT brain_deployment_release_receipts_target_check
    CHECK (
      target ~ '^hatchable-v[1-9][0-9]{0,8}$'
      OR target ~ '^cf-edge-shield-[a-f0-9-]{8,64}$'
    );
