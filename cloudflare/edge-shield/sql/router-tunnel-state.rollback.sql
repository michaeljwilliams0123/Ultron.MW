-- Safe, FK-ordered rollback for router-tunnel-state.sql.
-- IMPORTANT: Run ONLY when rolling back PR #908 and after confirming zero active leases
-- (`SELECT COUNT(*) FROM public.brain_router_dispatch_leases WHERE lease_expires_at > NOW();` = 0).
-- Touches ONLY the 3 new additive router tables and their partial index;
-- does NOT alter or drop any existing Cloudflare Worker or brain_* table.

BEGIN;

DROP INDEX IF EXISTS public.idx_brain_tunnel_ingests_dispatch;
DROP TABLE IF EXISTS public.brain_absorption_index;
DROP TABLE IF EXISTS public.brain_router_dispatch_leases;
DROP TABLE IF EXISTS public.brain_tunnel_ingests;

COMMIT;
