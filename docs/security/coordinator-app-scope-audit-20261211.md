# Shared Coordinator App Installation Permission Audit (2026-12-11)

- **Issue:** `#687` (`Audit shared Coordinator App installation permissions and safely reduce unused scopes`)
- **Base `main`:** `380a124b498ed857f4ce556c41c3fa2d0de0214c`
- **App / Installation:** `ultron-coordinator` (App ID `5633654`, installation `179066535`, repository `1424939667` / `michaeljwilliams0123/Ultron.MW`)
- **Spend:** `$0` incremental spend; read-only source audit, no credential or App setting mutation.

## 1. Live Consumer & Token-Mint Scope Inventory

| Consumer | Mint / Scope Mechanism | Requested Permissions | Repository Binding |
|---|---|---|---|
| `cloud/hatchable/lib/github-branch-canary.js` | `createBranchIdentity` (`getTokenForScope`) | `metadata: read`, `contents: write` | `1424939667` (`#527` canary) |
| `cloud/hatchable/lib/github-pr-comment-canary.js` | Explicit down-scoped token request | `issues: write`, `pull_requests: write`, `metadata: read` | `1424939667` |
| `cloud/hatchable/lib/chat-executor.js` | Explicit down-scoped token request | `pull_requests: write`, `contents: write`, `metadata: read` (read-only `GET /check-runs`) | `1424939667` |
| `cloud/hatchable/lib/council-deep-dispatch.js` | Explicit down-scoped token request | `actions: write`, `contents: read` | `1424939667` |
| `cloud/hatchable/lib/mahoraga-actions.js` | Explicit `permissions` parameter | Operation-scoped `permissions` | `REPO_ID` (`1424939667`) |
| `src/auth/identity-factory.mjs` | `getTokenForScope(operationOrRequest)` | Operation-specific least-privilege; rejects unknown/elevated scopes before mint | `repositoryId` + `installationId` |
| `scripts/github-app-proxy-preflight.mjs` | Explicit down-scoped token request | `contents: read` | `repositoryId` |

## 2. Installation Scope Disposition & Reduction Plan

The shared Coordinator App installation advertises `administration`, `actions`, `issues`, `pull_requests`, `checks`, `workflows`, and `secrets` write permissions (`#687`).

1. **Retain (Active Down-Scoped Consumers):**
   - `contents: write` (`github-branch-canary.js`, `chat-executor.js`) — preserves `#527` exact canary scope (`metadata: read`, `contents: write` on `1424939667`).
   - `issues: write` (`github-pr-comment-canary.js`).
   - `pull_requests: write` (`github-pr-comment-canary.js`, `chat-executor.js`).
   - `actions: write` (`council-deep-dispatch.js`).
   - `metadata: read` (all consumers).
2. **Confirmed Unused Scopes for Owner-Reviewed Removal:**
   - `administration: write` — no Coordinator App consumer in `cloud/hatchable/lib/` or `src/` requests `administration: write` (Admin Sandbox readback uses `administration: read` via `ADMIN_OPERATOR_APP_ID` in `scripts/verify-admin-operator.mjs`).
   - `workflows: write` — no Coordinator App consumer requests `workflows: write`.
   - `secrets: write` — no Coordinator App consumer requests `secrets: write`.
   - `checks: write` — confirmed unused across `cloud/hatchable/` and `src/`; `cloud/hatchable/lib/chat-executor.js`, `cloud/hatchable/lib/release-github-readback.js`, and `cloud/hatchable/api/brain/governance-acceptance.js` only issue read-only `GET /commits/{sha}/check-runs` requests (safe to remove `checks: write` or retain `checks: read`).

## 3. Verification & Rollback Procedure

- **Pre-removal check:** Owner confirms in GitHub App `5633654` settings/audit log that no out-of-repo workflow depends on `administration`, `workflows`, `secrets`, or `checks` write.
- **Post-removal verification:** Re-run `#527` branch canary (`metadata: read`, `contents: write`), `github-pr-comment-canary`, `council-deep-dispatch`, and `Verify` CI.
- **Rollback:** Re-enable the removed permission in GitHub App `5633654` settings and accept the installation permission update on `179066535`.
