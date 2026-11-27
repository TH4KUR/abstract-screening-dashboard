-- Backend Performance Benchmark Suite (PostgreSQL / Supabase SQL Editor)
-- Run with an active event UUID replacing :EVENT_ID below to capture live
-- EXPLAIN (ANALYZE, BUFFERS) timings and index usage after applying migration 0009.
--
-- Target SLAs (at 500 submissions / 2,000 evaluations):
--   1. get_judge_submissions   < 50 ms
--   2. get_team_head_submissions < 70 ms
--   3. get_event_rankings      < 80 ms
--   4. get_event_analytics     < 40 ms
--   5. get_storage_node_byte_totals < 10 ms

-- Check index utilization on hot tables
SELECT
  relname AS table_name,
  indexrelname AS index_name,
  idx_scan,
  idx_tup_read,
  idx_tup_fetch
FROM pg_stat_user_indexes
WHERE schemaname = 'public'
ORDER BY relname, idx_scan DESC;

-- Example parameterized query plan checks (run inside an admin SQL session)
-- Replace '00000000-0000-0000-0000-000000000000' with an active event UUID:
EXPLAIN (ANALYZE, BUFFERS)
SELECT * FROM public.get_event_rankings(
  '00000000-0000-0000-0000-000000000000'::uuid,
  'prelims'
);

EXPLAIN (ANALYZE, BUFFERS)
SELECT public.get_event_analytics(
  '00000000-0000-0000-0000-000000000000'::uuid,
  'prelims'
);

EXPLAIN (ANALYZE, BUFFERS)
SELECT * FROM public.get_storage_node_byte_totals();

