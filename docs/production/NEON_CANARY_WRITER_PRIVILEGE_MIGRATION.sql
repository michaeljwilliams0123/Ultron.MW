-- Applied 2026-12-16 to Neon project calm-river-91779382,
-- branch br-damp-glade-ardsqhti, database ultron. Retained as the exact
-- migration record; recheck target and ACL before any reapplication.
-- Precondition ACL: ultron_cutover_canary_writer=arwd/ultron_owner.
-- The Worker canary performs INSERT ... ON CONFLICT DO NOTHING and SELECT only.
BEGIN;
REVOKE UPDATE, DELETE ON TABLE cutover_acceptance.operation_canary
  FROM ultron_cutover_canary_writer;
COMMIT;

-- Verified postcondition: ultron_cutover_canary_writer=ar/ultron_owner.
-- Independent readback query:
-- SELECT has_table_privilege('ultron_cutover_canary_writer',
--   'cutover_acceptance.operation_canary', 'SELECT') AS can_select,
--   has_table_privilege('ultron_cutover_canary_writer',
--   'cutover_acceptance.operation_canary', 'INSERT') AS can_insert,
--   has_table_privilege('ultron_cutover_canary_writer',
--   'cutover_acceptance.operation_canary', 'UPDATE') AS can_update,
--   has_table_privilege('ultron_cutover_canary_writer',
--   'cutover_acceptance.operation_canary', 'DELETE') AS can_delete;
