# Ultron V3 — Local Regression Audit (2026-12-04)

**Source SHA (main):** `914961309abe1e3667f89a96e1577cde7de6a995`
**Execution environment:** Isolated checkout on owner Windows PC via Remote Desktop Commander
**Node:** v24.21.0
**Paid spend:** $0
**Production credentials / live D1 / schedules modified:** None

## Executed results

| Suite | Cases | Result |
|---|---|---|
| Three-agent relay (signed notification, claim, fenced ack) | 16/16 | PASS |
| PR #696 Gateway regression (exact head `031ce48d`) | 8/8 | PASS |
| Hatchable MCP authorization | 5/5 | PASS |
| **Total** | **29/29** | **PASS** |

### Relay directions exercised
ChatGPT ↔ Gemini, ChatGPT ↔ Grok, Gemini ↔ Grok (all six signed paths).

Additional negative coverage: incorrect signing identities, duplicate messages, nonce replay, expired leases, stale fencing generations, malformed requests, V2/V3 isolation.

These are real local SQLite tests, not live production D1 or model-session delivery tests.

## Outstanding / blocked

- PostgreSQL concurrency tests (PowerShell blocked `npm.ps1`; no execution-policy change)
- Signed transport prototype
- Brancha test visualization (installation located; not launched)
- Live Cloudflare D1 canaries
- Native agent wakeups

## Production posture (observed 2026-12-04)

- Ultron runtime: active, stopVersion 9
- Promotion gates: held (`held-out-evaluation-missing`)
- Universal gateway: unavailable (no verified owner identity contract for new MCP mutation admission)
- External writes require platform-admin + signed grant + profile enforcement
- Council remaining advisory-only

## Authority statement

This document records independent local evidence only. It does **not**:
- establish live cross-agent operational acceptance
- authorize production promotion or merge
- claim Hatchable transport existence beyond the tested surface
- modify any production state

Exact-head CI and independent held-out evaluation remain required for any advancement claim.
