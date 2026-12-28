-- Apply once to the production ultron database before deploying the Worker.
-- Roll back the Worker consumer first, then DROP VIEW migration_archive.edge_release_receipts.
BEGIN;
SET LOCAL lock_timeout = '1200ms';
CREATE VIEW migration_archive.edge_release_receipts WITH (security_barrier = true) AS
SELECT r.id, r.target, r.source_sha, r.artifact_digest, r.created_at
FROM public.brain_deployment_release_receipts AS r
JOIN public.brain_authority_grants AS g ON g.grant_id = r.grant_id
WHERE r.independent_readback
  AND r.manifest_file_count > 0
  AND r.target ~ '^cf-edge-shield-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'
  AND g.actor = 'owner:michaeljwilliams0123'
  AND g.operation = 'cloudflare.release.authorize'
  AND g.policy_sha = r.policy_sha
  AND r.created_at BETWEEN g.created_at AND g.expires_at
  AND g.resource = 'cloudflare:deployment:ultron-edge-shield:' || r.target
      || ':' || r.artifact_digest || ':source:' || r.source_sha;
GRANT SELECT ON migration_archive.edge_release_receipts TO ultron_cutover_archive_reader;
COMMIT;
