# Hatchable Runtime SDK, Session, and RP_ID Dependency Map (#757 Step 1)

**Source baseline:** `5f7966b0837ca6e064fef5a99ef8df35d1a746b8` (`cloud/hatchable`, 341 deployable files)  
**Scope:** Issue #757 Acceptance Sequence Step 1 — map runtime `'hatchable'` SDK dependencies, `req.member?.handle` session gates, and `ultron-mw-cloud.hatchable.site` `RP_ID` / `ORIGIN` / UI references before packaging canonical UI with Cloudflare Workers Static Assets.  
**Cost / Parity:** `$0` incremental spend; zero modifications to `cloud/hatchable/*` (341-file Hatchable parity preserved).

## 1. Runtime `'hatchable'` SDK Imports (71 files)

No `package.json` or `@hatchable/*` package exists inside `cloud/hatchable/`; all platform bindings are imported directly from `'hatchable'`:

| Primitive | Import Count | Primary Consumers | Cloudflare Workers Cutover Target |
|---|---:|---|---|
| `db` | 60 | `api/brain/*.js` | Cloudflare Hyperdrive / external PostgreSQL pool (single authoritative ledger) |
| `config` | 39 | `api/brain/*.js`, `lib/council-room-core.js`, `lib/origin-lock.js`, `mcp/ultron_gemini_message.js` | Cloudflare Workers Secrets / Environment Bindings |
| `events` | 20 | `api/brain/*.js` (`autonomy`, `cloud-action`, `command`, `council-room*`, `scheduler-edge-wakeup`, `tick`, etc.) | Cloudflare Durable Object WebSocket / SSE or polling readback |
| `api` | 18 | `api/brain/*.js`, `mcp/ultron_connectivity.js`, `mcp/ultron_gitlab_branch_write.js`, `mcp/ultron_gitlab_ci.js`, `mcp/ultron_gemini_message.js` | Outbound `fetch()` with Workers Secrets OAuth / API-key bindings |
| `scheduler` | 11 | `api/brain/command.js`, `composio-event.js`, `council-room*.js`, `events.js`, `github-workflow-webhook.js`, `run.js`, `scheduler-edge-wakeup.js`, `scheduler-recovery-canary.js`, `tasks.js`, `tick.js` | Cloudflare Cron Triggers + Durable Object / Workflows |
| `webhooks` | 2 | `api/brain/council-deep-callback.js`, `api/brain/github-workflow-webhook.js` (`webhooks.verifyHmac`) | Web Crypto API (`crypto.subtle`) HMAC-SHA256 verification in Worker |
| `storage` | 1 | `api/brain/local-workbooks.js` | Cloudflare R2 bucket binding |
| `browser` | 1 | `api/brain/run.js` (imported; unused in current handler) | Remove unused import or route via external authorized browser bridge |

Counts are files containing each named SDK import, not call counts. The scanner is a lexical inventory of named imports and literal references, not a complete semantic dependency or authorization audit; dynamic imports, aliases of request objects, and indirect authentication checks require separate review.

## 2. Owner Session Auth (`req.member?.handle`) (38 API routes)

Thirty-eight `api/brain/*.js` files contain a direct `req.member.handle` or `req.member?.handle` reference. These are owner-session review candidates, not proof that every route enforces the same gate:
- `action-desk.js`, `admin-sandbox-passkey.js`, `c06-live-canary.js`, `chat-execute.js`, `chat-pr.js`, `cloud-action.js`, `cloudflare-edge-health.js`, `composio-v3.js`, `connector-regression.js`, `connectors.js`, `coordinator-proof.js`, `council-issue-plan.js`, `council-issues.js`, `council-memory.js`, `council-room-approval.js`, `council-room-progress.js`, `council-room.js`, `crypto-verify-selftest.js`, `deep-verify.js`, `deep.js`, `deployment-release-receipt.js`, `events-token.js`, `github-app-proof.js`, `github-branch-canary.js`, `github-branch-passkey.js`, `github-pr-comment-canary-status.js`, `github-pr-comment-canary.js`, `github-pr-comment-passkey.js`, `gitlab-branch.js`, `gitlab-passkey.js`, `governance-acceptance.js`, `local-workbooks.js`, `owner-passkeys.js`, `release-passkey.js`, `release-standing-policy.js`, `session.js`, `universal-cloud.js`, `workers-ai.js`.

**Cutover requirement:** Replace Hatchable's injected `req.member` session context with Cloudflare Access / signed owner session verification at the Worker boundary while preserving `401`/`403` fail-closed responses and `Cache-Control: private, no-store`.

## 3. WebAuthn `RP_ID`, `ORIGIN`, and Host Coupling (`ultron-mw-cloud.hatchable.site`)

The lexical scanner found 37 host-reference files, including documentation and discovery metadata.

- **Backend WebAuthn `RP_ID` / `ORIGIN` constants:** `lib/webauthn-owner.js`, `lib/admin-sandbox-passkey.js`, `lib/c04-passkey-comment.js`, `lib/chat-executor.js`, `lib/github-branch-passkey.js`, `lib/owner-passkey-authorization.js`, `lib/owner-passkey-enrollment.js`, `lib/release-passkey.js`, `lib/standing-release-policy.js`, plus `ORIGIN` checks in 15 `api/brain/*.js` handlers (e.g., `api/brain/release-passkey.js` checks `req.headers?.origin === 'https://ultron-mw-cloud.hatchable.site'`).
- **Frontend UI `RP_ID` mismatch to resolve on cutover:**
  - `public/github-branch-canary.js`, `public/release-owner.js`, and `public/standing-policy.js` already validate `rpId === location.hostname`.
  - `public/github-pr-comment-canary.js` (line 234) and `public/admin-sandbox-owner.js` (lines 5, 30) hardcode `'ultron-mw-cloud.hatchable.site'` and must be parameterized before serving from a non-Hatchable Workers hostname.
  - Note: Existing enrolled WebAuthn passkeys bound to `rpId = 'ultron-mw-cloud.hatchable.site'` cannot be asserted on a different registrable domain; cutover to a new hostname requires owner passkey re-enrollment on the new `RP_ID`.
- **Static URLs / Discovery:** `public/.well-known/oauth-protected-resource/mcp`, `public/robots.txt`, `public/sitemap.xml`, `public/sitemap.md`, `public/llms.txt`, `public/llms-full.txt`, `public/agent-guide.html`, `public/agent-guide.md`, `public/core/cloud-status.mjs`, `public/council-front-door.js`, `lib/council-deep-dispatch.js`.

## 4. Verification

Run the deterministic dependency scanner and regression suite:
```bash
node scripts/audit-hatchable-cutover-deps.mjs cloud/hatchable
node --test test/hatchable-cutover-deps.test.mjs
```
