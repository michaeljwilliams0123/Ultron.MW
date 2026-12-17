# Hatchable to Neon reconciliation checkpoint

Observed 2026-12-16 18:25 UTC. Incumbent: Hatchable project `proj_A6GCXRSKizko`, application schema `app_a46c588d90c3a18f`. Candidate: Neon project `calm-river-91779382`, branch `br-damp-glade-ardsqhti` (`migration-rehearsal`), database `ultron`, schema `public`. Both were queried directly through their provider SQL tools. This is a read-only checkpoint, not a cutover watermark or a consistent cross-provider snapshot.

## Schema and row inventory

The 67 application table names match, excluding Hatchable's platform table `__hatchable_migrations`. All 625 corresponding columns match by table, name, data type and nullability. Both sides list 173 indexes with matching table/name pairs and unique flags. Index definitions and column order, defaults, constraints, foreign keys and sequences have not yet been reconciled. Row counts differ in 36 of the 67 application tables:

| Table | Hatchable | Neon |
| --- | ---: | ---: |
| `brain_authority_grants` | 28 | 0 |
| `brain_autonomous_release_claims` | 1 | 0 |
| `brain_council_assessments` | 749 | 0 |
| `brain_council_cases` | 107 | 0 |
| `brain_council_execution_events` | 157 | 0 |
| `brain_council_executions` | 53 | 0 |
| `brain_deep_objectives` | 4 | 0 |
| `brain_deployment_release_receipts` | 16 | 0 |
| `brain_events` | 9,733 | 3,909 |
| `brain_github_approval_nonces` | 856 | 0 |
| `brain_mcp_provider_writes` | 2 | 0 |
| `brain_owner_autonomy_profile` | 1 | 0 |
| `brain_owner_passkey_challenges` | 27 | 0 |
| `brain_owner_passkey_enrollments` | 21 | 0 |
| `brain_owner_passkeys` | 2 | 0 |
| `brain_release_dispatch_nonces` | 11 | 0 |
| `brain_release_dispatch_windows` | 8 | 0 |
| `brain_research_observations` | 7 | 0 |
| `brain_runtime_control` | 1 | 0 |
| `brain_scheduler_slots` | 801 | 763 |
| `brain_signed_admission_guard` | 1 | 0 |
| `brain_signed_inbox` | 3 | 0 |
| `brain_standing_policy_challenges` | 4 | 0 |
| `brain_standing_release_policies` | 2 | 0 |
| `brain_tasks` | 2,783 | 1,324 |
| `browser_acceptance_effects` | 1 | 0 |
| `c06_live_receipts` | 3 | 0 |
| `council_room_jobs` | 124 | 0 |
| `council_room_messages` | 125 | 0 |
| `council_room_threads` | 6 | 0 |
| `github_idempotent_executions` | 2 | 0 |
| `github_pr_comment_executions` | 6 | 0 |
| `governance_acceptance_receipts` | 48 | 0 |
| `hf_lab_cache` | 1 | 0 |
| `mahoraga_actions` | 9 | 0 |
| `owner_vault` | 77 | 0 |

The other 31 tables have equal row counts: 29 are empty on both sides. The two nonempty tables, `brain_composio_principals` (2 rows) and `brain_notes` (166 rows), have identical sorted multisets of `md5(to_jsonb(row)::text)` checksums across providers. This comparison does not establish a final cutover watermark.

## Key and content comparison

For three core tables, each provider computed `md5(to_jsonb(row)::text)` inside PostgreSQL. The comparison used primary keys (`id`) for tasks and events and `slot_key` for scheduler slots. Only keys and digests were compared; row bodies and credential fields were not exported.

These MD5 values are comparison checksums, not release signatures or a substitute for the final transactional reconciliation.

| Table | Common keys with equal row hash | Hatchable-only keys | Neon-only keys | Common keys with differing hash |
| --- | ---: | ---: | ---: | ---: |
| `brain_tasks` | 1,324 | 1,459 | 0 | 0 |
| `brain_events` | 3,909 | 5,824 | 0 | 0 |
| `brain_scheduler_slots` | 763 | 38 | 0 | 0 |

Neon's `brain_tasks` rows are all `done`, with maximum ID `15622` and latest `updated_at` 2026-12-15 04:40:35 UTC. Hatchable has queued and blocked tasks and recent ID `16252`. The live incumbent continues changing, so these counts are a checkpoint only.

## Disposition

Full migration parity is **not verified**. No rows were copied, no database authority changed, and no scheduler or writer fence moved. Before cutover: classify every table's required state and credential handling; verify schema constraints and sequences; capture a recoverable backup within the $0 spend rule; migrate missing records behind a single-writer fence; then compare complete key sets, canonical row hashes, foreign keys, statuses and a final watermark. Sensitive owner and credential tables require their existing custody rules during that work.

## Later direct-provider checkpoint (2026-12-17)

The original 2026-12-16 counts above remain a dated checkpoint. Fresh direct SQL returned 2,825 Hatchable tasks versus 1,853 Neon tasks (all Neon rows `done`), 10,023 versus 3,909 events, 820 versus 812 scheduler slots, and 77 versus zero `owner_vault` rows. The destination task and slot counts increased since the original checkpoint, while the event count did not. The cause and full key/hash parity of that increase have not been established. Hatchable `/api/brain/tick` remained active and last fired at 2026-12-17 12:40:05 UTC. No database or scheduler authority moved.

The 23 application sequence definitions match by name, data type, start, minimum, maximum and increment. Named constraints for `brain_tasks`, `brain_events` and `brain_scheduler_slots` match by name and type after excluding generated not-null names. The task sequence's live value was unsafe: Neon had `last_value=15639`, `is_called=false`, versus maximum stored task ID 15980 and an occupied next ID. The incumbent sequence was at 16590. Neon's rehearsal sequence was advanced to 16590 and read back with `is_called=true` and maximum stored ID still 15980; no task row changed. This is a provisional collision repair, not proof of final sequence or data parity. All sequence values, constraint definitions, index definitions, foreign keys and the final migration watermark still require reconciliation.

The [redacted checkpoint](evidence/2026-12-17-worker-neon-checkpoint.json) retains provider identifiers, query timestamps and readbacks without row contents or credentials.
