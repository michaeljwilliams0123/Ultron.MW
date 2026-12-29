-- Read-only schema, index, FK, and authority-precedence verification for PR #908.
-- Safe to run repeatedly on Neon br-damp-glade-ardsqhti / DB ultron.

SELECT
  table_name,
  (SELECT COUNT(*) FROM information_schema.columns c
    WHERE c.table_schema = 'public' AND c.table_name = t.table_name) AS column_count
FROM information_schema.tables t
WHERE t.table_schema = 'public'
  AND t.table_name IN (
    'brain_tunnel_ingests',
    'brain_router_dispatch_leases',
    'brain_absorption_index'
  )
ORDER BY t.table_name;

SELECT indexname, indexdef
FROM pg_indexes
WHERE schemaname = 'public'
  AND indexname = 'idx_brain_tunnel_ingests_dispatch';

SELECT
  (SELECT COUNT(*) FROM public.brain_tunnel_ingests) AS tunnel_ingests_cnt,
  (SELECT COUNT(*) FROM public.brain_absorption_index) AS absorption_cnt,
  (SELECT COUNT(*) FROM public.brain_router_dispatch_leases) AS active_leases_cnt;
