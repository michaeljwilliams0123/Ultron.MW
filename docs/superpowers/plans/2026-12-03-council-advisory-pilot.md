# Council Advisory Pilot Implementation Plan

## Scope and rollout

Separate PR reporting, merge authority, production release proof, and agent execution. This patch has no enabled configuration and does not change protection, credentials, standing release policy, or production. The trusted-main policy may later opt in with `routineDocumentationAdvisory: true` only after an owner-approved sandbox replay, fresh check-inventory hardening, and review of the actual GitHub branch settings.

1. Shadow-classify small Markdown-only additions or edits. Require complete exact-head and base evidence, trusted non-sensitive classification, and an advisory-only hold. Code, auth, workflows, renames, missing CI, incomplete analysis, and explicit dissent stay on the existing path. A bare quorum shortfall or unexplained hold is not enough.
2. In the sandbox, compare disabled and opt-in behavior on unchanged CI evidence, a benign documentation PR, and a security-path counterexample. Check GitHub auto-merge eligibility separately; a neutral verdict is not evidence that GitHub will arm it. Confirm the live publisher is the intended GitHub App and that the protected branch does not rely on the same check to distinguish a pass from a neutral report.
3. Confirm `gatePasses` and release readback still reject neutral. Keep enhanced validation for code until a separate reviewed rollout. Revert the opt-in setting to roll back; confirm the next exact-head publication is back on the unchanged gate.
4. Before live activation, reconcile #674's check-run fixtures and attempt ordering and repeat the sandbox after any candidate changes. Review #675 for reporting overlap rather than merging overlapping changes blindly.

## Agents beyond GitHub Apps

Keep the existing Hatchable scheduler and PostgreSQL ledger as coordinator, verifier, and durable record. Pilot isolated Cloudflare Worker deployments for Builder, Steward, and Sentinel. Each role needs a separate workload identity and private signing key in that role's deployment, with only a verifier-held public key, revocation state, and a narrow coordinator endpoint. Do not give role workers GitHub or database write tokens. One dedicated GitHub App remains the narrow check publisher; it is not where the roles run.

1. **Receipt-only pilot:** Bind a single-use coordinator challenge to role, lease, repository, exact head/base, operation, and evidence digest. Accept only the matching role signature, atomically consume the challenge, then read back and independently verify the committed receipt. Cover replay, stale lease, wrong role/digest, wrong target, revoked key, and cancellation.
2. **Evidence repair:** Keep old terminal records and gaps intact. For new runs, distinguish observed read, exact provider readback, actor attribution, and model-backed assessment. Sentinel can start with a read-only exact-repo/main observation. Builder's branch creation and Steward's label changes need operation-specific evidence on disposable sandbox targets, not a retrofit of identity or effect verification onto historical rows.
3. **Reasoning pilot:** Allow a single explicitly free model canary behind hard quota, budget reservation, and no paid fallback. Report quota exhaustion as unavailable, never as an approval. Expand to the remaining roles only once the pilot has independently verifiable receipts and a tested kill switch.
4. Keep release proof unchanged until a separately reviewed migration. Separate keys/services under one owner demonstrate separately authenticated workload identities, not seven independent organizations or even seven independent administrators. Maintain separate current-main and historical-deployment evidence views.

Provider references: [Hatchable SDK](https://hatchable.com/docs/developers/sdk), [Cloudflare Worker secret bindings](https://developers.cloudflare.com/workers/configuration/secrets/), [Workers AI limits](https://developers.cloudflare.com/workers-ai/platform/errors/), [GitHub App installation tokens](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-an-installation-access-token-for-a-github-app).
