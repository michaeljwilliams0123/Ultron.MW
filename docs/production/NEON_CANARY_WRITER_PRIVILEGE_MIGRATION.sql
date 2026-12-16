-- Candidate for reviewed application to Neon project calm-river-91779382,
-- branch br-damp-glade-ardsqhti, database ultron. Do not run against another
-- branch or role. Confirm the current ACL and owner before applying.
-- Observed ACL on 2026-12-16: ultron_cutover_canary_writer=arwd/ultron_owner.
-- The Worker canary performs INSERT ... ON CONFLICT DO NOTHING and SELECT only.
BEGIN;
REVOKE UPDATE, DELETE ON TABLE cutover_acceptance.operation_canary
  FROM ultron_cutover_canary_writer;
COMMIT;

-- Postcondition for independent readback, run separately:
-- SELECT has_table_privilege('ultron_cutover_canary_writer',
--   'cutover_acceptance.operation_canary', 'SELECT') AS can_select,
--   has_table_privilege('ultron_cutover_canary_writer',
--   'cutover_acceptance.operation_canary', 'INSERT') AS can_insert,
--   has_table_privilege('ultron_cutover_canary_writer',
--   'cutover_acceptance.operation_canary', 'UPDATE') AS can_update,
--   has_table_privilege('ultron_cutover_canary_writer',
--   'cutover_acceptance.operation_canary', 'DELETE') AS can_delete;
