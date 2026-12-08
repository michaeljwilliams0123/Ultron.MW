# Coordinator App Installation Permission Audit (#687)

Static inventory of every `/app/installations/:id/access_tokens` minting path on `main` (`7bc6872`).

## 1. Unscoped Mint Path Check
- **Result**: `0` unscoped mint paths across `cloud/`, `scripts/`, and `src/` (`13/13` minting sites enforce both `repository_ids` / `repositories` and explicit `permissions`).
- **#527 Canary Preservation**: `cloud/hatchable/lib/github-branch-canary.js` requests `{ contents: 'write', metadata: 'read' }` for `repository_ids: [1424939667]`, and `cloud/hatchable/lib/github-app-installation-proof.js` down-scopes to `{ metadata: 'read' }`.

## 2. Unused Broad Permissions (Safe to Remove from Shared App)
No active `/access_tokens` consumer requests these scopes:
- `checks:write` (only `checks:read` is used by `src/council-members.mjs` and `src/github-principal-policy.mjs`)
- `workflows:write`
- `secrets:write`
- `variables:write`
- `webhooks:write`

## 3. Retained Broad Permissions (Owner-Reviewed Exception Required)
- `administration:write` — `src/admin-sandbox-runtime.mjs`, `scripts/verify-admin-operator.mjs`
- `actions:write` — `cloud/hatchable/lib/council-deep-dispatch.js`
- `contents:write` — `cloud/hatchable/lib/chat-executor.js`, `cloud/hatchable/lib/github-branch-canary.js`
- `issues:write` — `cloud/hatchable/lib/github-pr-comment-canary.js`
- `pull_requests:write` — `cloud/hatchable/lib/chat-executor.js`, `cloud/hatchable/lib/github-pr-comment-canary.js`

## 4. Verification & Rollback
```sh
node scripts/audit-coordinator-app-permissions.mjs
node --test test/coordinator-app-permissions-audit.test.mjs
```
If removing an unused installation permission in GitHub App settings breaks an unforeseen workflow, restore that single permission in GitHub App **Permissions & events** and re-run `scripts/verify-admin-operator.mjs` and `scripts/verify-secondary-admin.mjs`.
