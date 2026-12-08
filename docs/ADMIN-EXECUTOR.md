# Admin App v1 — Executable GitHub administration

**Tracker:** [#169](https://github.com/michaeljwilliams0123/Ultron.MW/issues/169)
**State:** candidate implementation in PR #198; **not a connected/deployed Admin App**.

## Purpose
Give Ultron **actual executable** repository administration through GitHub REST API, rather
than an advisory council comment that pretends to be authorization. A server-side, separately
installed Admin GitHub App performs admitted operations. No model instruction, council
report, ChatGPT comment, runner log, or ordinary Repair App token grants Admin authority.

## Exposed capabilities

| Operation | GitHub permission | Authorization | Postcondition |
| --- | --- | --- | --- |
| `actions.dispatch` | Actions: write | scoped independently verified grant | dispatch accepted; async receipt required |
| `actions.rerun_failed` | Actions: write | scoped independently verified grant | dispatch accepted; async run readback |
| `actions.cancel` | Actions: write | scoped independently verified grant | cancel accepted; async run readback |
| `actions.enable` / `actions.disable` | Actions: write | fresh exact-plan owner step-up | workflow state independently read back |
| `repository.settings.update` | Administration: write | fresh exact-plan owner step-up | exact setting value independently read back |
| `webhooks.ping` | Webhooks: write | fresh exact-plan owner step-up | dispatch accepted; external receipt needed |

Only three trusted workflow names, main ref, and the named reversible repository settings
`delete_branch_on_merge` and `allow_squash_merge` enter the v1 contract. No arbitrary
workflow file, arbitrary repository, URL, protected-branch bypass, secrets, billing,
visibility change, workflow YAML edit, ruleset mutation, or token minting.

## Call chain

1. The trusted controller reads current stop/revoke state, accepted owner objective and
   exact task plan with expiry, zero-cost budget and idempotency key.
2. A **separate credential/identity service** reads the Admin GitHub App installation
   ID, repository ID, actor reference, grant permissions and expiration at runtime.
   Configured env var names alone do not prove identity.
3. An **independent owner authority service** validates an exact-plan digest.
   Standing grants may cover only bounded ordinary Actions operations. Workflow
   enable/disable, settings updates and webhook ping require fresh owner step-up.
4. The executor reads GitHub's exact precondition state and durably reserves the
   mutation before dispatch. The ledger must implement atomic unique reservation.
5. The authenticated transport executes a single allowlisted GitHub REST request.
   If a response may be lost, the ledger marks `reconcile-required`; it never
   repeats an uncertain external write.
6. Settings/enable-disable read back and verify the target state. Async Actions
   results remain `dispatched-unverified` until another observer validates
   the resulting run and task postcondition.

`src/admin-executor.mjs` supplies the tested admission/dispatch logic.
`src/admin-github-transport.mjs` supplies a strict authenticated request
adapter. Both require trusted runtime injection and are **not self-activating**.

### Integration requirements

- Deploy only after an authorized, separate Admin GitHub App is installed with
  effective grants read back. Never reuse the Repair App credential or an
  owner personal access token as an unstated fallback.
- Store secrets only inside the separate authenticated credential service, never
  in issue/PR text or the model's input. Token material must not enter receipts.
- Use Hatchable/PostgreSQL to provide atomic `ledger.reserve`, `ledger.mark`,
  `control.read`; a separately authenticated owner approval verifier supplies
  `authority.verify`.
- Run a reversible, owner-approved canary against a specifically named target,
  verify the exact owner approval, actual installation identity, request and
  independent GitHub after-state. Test stale object and lost-response negatives.
- Require exact-head tests and independent security review before merge/activation.

### What this PR does not establish

This source alone is **not** proof of a live Admin App installation, fresh owner
step-up, hosted secret, connected Hatchable API, successful live mutation or
protected release. The administrator identity and live canary requirements in
#169 remain open until separately verified. The existing hourly Continuum
automation/council does not get these privileges from this PR.

No paid services may be activated without separate permission; **$0/day paid spend**.

### #629: isolated Admin Sandbox write acceptance candidate

The trusted server may explicitly compose `executeAdminSandboxOperation` with
`createAdminSandboxGitHubTransport` and the existing authenticated identity,
owner-step-up, stop-state and durable reservation services. The entry point
is restricted to repository `michaeljwilliams0123/Ultron.MW-Admin-Sandbox`
(ID `1475989901`), operation `repository.settings.update`, and the single
boolean setting `delete_branch_on_merge`. Neither user plans nor environment
variables can select another repository. The primary executor remains unchanged
in scope. Both sandbox precondition reads and the postcondition read require
the exact numeric repository ID and full name.

No automatic activation, provider-dispatch route, or credential enrollment
is supplied by this change. The candidate proof-only route is described below.
Migration `0046_admin_passkey_stepup.sql` only admits the canonical
Ultron.MW resource for GitHub administrative challenges; it rejects the
Admin Sandbox resource even with a matching fixture grant. A sandbox ceremony
must persist a distinct, exact resource binding and prove it cannot consume
primary-repository approvals. Do not substitute the primary repository's
challenge or relax its existing fence. The deployment must independently verify
that these services belong to the same sandbox installation and bind the
credential to that verified identity. A caller-supplied simulated authority
or in-memory ledger is not acceptable for production.

From a trusted, authenticated environment with the existing Admin Operator
App configuration, an operator may explicitly verify write permission:

```sh
node scripts/verify-admin-operator.mjs --write-permission
```

The default command remains read-only. The explicit probe requests a temporary
token for exactly the sandbox repository ID with `administration:write` and
implicit `metadata:read`, reads the current setting, and revokes that token.
No repository mutation is performed; the probe is not a write receipt. A
failed revocation prevents a success result. Keep private keys and tokens in
the trusted environment; never paste them into a PR, issue, or chat.

After deploying reviewed trusted composition, independently observe the
initial setting, authorize an exact forward plan with a fresh owner step-up,
execute once, independently read back the repository identity and setting,
and capture its durable receipt. Then authorize a distinct inverse plan and
idempotency key and verify restoration. If a write outcome is uncertain,
reconcile instead of replaying or blindly compensating. Do not disable required
workflows, change primary repository settings, or enable the pilot.

Regression tests (offline doubles only):

```sh
node --test test/admin-sandbox-scope.test.mjs test/verify-admin-sandbox-write-permission.test.mjs
```

Production acceptance requires authenticated provider observations, durable
receipts and independently verified compensation at the deployed source SHA.


### #629: durable sandbox admission candidate (migration 0060)

A single durable slot covers the fixed sandbox setting. A second request
cannot consume its approval while the first is reserved or unresolved.
Verified completion frees the slot. If the executor stops before invoking
the provider mutation, a durable `aborted-before-dispatch` record also frees the
slot without restoring the consumed grant. A new attempt requires separate
owner authorization. If the abort record cannot be confirmed, the executor
reports an uncertain result. An uncertain provider outcome holds the slot; it must not be cleared or retried by timeout. A trusted reconciliation
path, owner assertion verifier, and deployed composition remain release blockers.

Migration `0060_admin_sandbox_admission.sql` preserves all 0046 resource
constraints and adds exactly one new Admin resource: the sandbox repository,
`repository.settings.update`, exact SHA-256 plan digest and policy
`b0142d77afb574aa567c885d973341f5ab34d146897f9b4bf25dcbf837bc8134`. No credentials are enrolled, no
capability flag is enabled, and no verified challenge is created by the migration.

`src/admin-sandbox-postgres-admission.mjs` supplies `authority.verify`,
`ledger.reserve`, `ledger.assertDispatch`, `ledger.mark` and `control.read`
for a **trusted Node runtime**. It does not verify WebAuthn assertions or mint
credentials. The independent verifier must first authenticate the owner,
verify the assertion against a registered, Admin-enabled passkey, check the
counter and persist the verified challenge. The underlying grant must bind
the plan idempotency key as `objective_id`, exact resource
`ultron:github:michaeljwilliams0123/Ultron.MW-Admin-Sandbox:sha256:<planDigest>`,
operation and fixed policy. No unverified grant is accepted. The owner must
already have selected the release profile; the current stop/profile versions
and Admin-specific capability are checked without changing defaults.

The PostgreSQL reserve function locks the grant, credential, capability,
profile, stop state and challenge, consumes the verified challenge and creates
a unique attempt in one transaction. If a response is lost, the existing claim
must not be replayed. The sandbox executor now requires a durable dispatch
fence which checks the same consumed grant and reserved attempt immediately
before dispatch, then checks the local plan/approval deadlines again.
There is still a distributed race between the final check and provider write;
a stop cannot cancel a request already in flight. No automatic rollback or
abandonment of uncertain writes is enabled. The terminal attempt record is
immutable and is not a production acceptance receipt by itself.

Run before reviewing any hosted integration:

```sh
node --test test/admin-sandbox-scope.test.mjs test/admin-sandbox-postgres-admission.test.mjs
```

The PostgreSQL lifecycle fixture seeds synthetic preverified grants for
database behavior only; it does not establish a real owner signature. Run with
the pinned PGlite dependency installed. Also verify concurrent sessions and
worker death on actual PostgreSQL. Do not deploy this unverified migration
until those tests and independent review pass.

Remaining: implement and review the hosted owner assertion preparation and
verification path; wire trusted, exact-installation credential/identity
services and the private DB adapters into an authenticated execution route;
collect independently authenticated before/after readback and a durable
receipt for the forward mutation and separately approved inverse. The
existing read-only and write-permission probes remain unchanged. A verified
runtime attempt and a separate independent observation are both required.

### #629: owner-signed sandbox proof (default off)

`POST /api/brain/admin-sandbox-passkey` is a proof-only route. It requires the
authenticated owner on the Hatchable origin and the explicit
`admin_sandbox_passkey_enabled` configuration. Leave it off until migration
0060 and the owner flow are reviewed. It cannot issue grants, enroll credentials,
dispatch GitHub requests or consume a verified approval.

Send `prepare` with the exact sandbox plan, an existing trusted exact-plan
`grantId`, and an enrolled, admin-capable `credentialId`. Preserve the plan
serialization for `submit`, which adds only the WebAuthn proof. The route
binds the challenge to that plan, credential, grant, current profile and stop
version. It records verification and the passkey counter together. An inverse
plan must have its own grant and assertion. A database outcome uncertainty
is not approval and must be investigated before attempting another write.

Production grant issuance, the owner confirmation UI, authenticated sandbox
installation wiring, multi-session tests and reconciliation are separate
requirements. This route does not satisfy production write acceptance.

### #629: signed-grant preparation and trusted Node runtime candidate

The default-off sandbox passkey endpoint also accepts prepare-signed with
plan, credentialId and an owner-signed envelope (payload and signature).
The server reads the pinned public key from its own configuration, verifies
the exact operation/resource/digest, current profile and stop versions, and
short grant lifetime; then atomically inserts the grant and an unverified
challenge. Generic delegated grant consumption cannot admit this operation.
The existing submit mode uses the returned grant ID and requires a genuine
WebAuthn assertion over that challenge. The owner must supply the envelope
from the separate owner-controlled signer; never upload the private key.

src/admin-sandbox-runtime.mjs composes the PostgreSQL admission adapter,
the sandbox executor and the narrow GitHub transport in a trusted Node
process. It checks the verified owner grant before credential exchange,
verifies the configured Admin App and its installation on the fixed repository,
requests one-repository administration-write/metadata-read scope, binds
readback and dispatch to the same in-memory token, and attempts revocation
on exit. No token or private key appears in the return value. Uncertain
effects are never replayed; failed token cleanup is explicit.

This is source-only candidate wiring. A hosted execution endpoint, mobile
owner confirmation UI, independent production credential configuration and
live forward/restoration evidence remain outstanding. Do not enable flags,
publish the route or treat synthetic test receipts as production approval.
### #629: authenticated executor binding candidate (A5-A7)

Migration 0062 adds an immutable binding between an already reserved sandbox
attempt and a verified exact-main workflow run/attempt and SHA-256 digest of
its OIDC token identifier. The bound dispatch function locks the attempt and
current owner authority, rechecks stop, profile, grant and token expiry,
and atomically claims dispatch with the binding. Duplicate run, token or
attempt cannot claim a second dispatch. An ambiguous database result is
not retry authority.

The private Node entry point executeAuthenticatedAdminSandboxWithInstallation
verifies the signed OIDC identity, checks canonical main again before
dispatch, and selects only the bound admission path. The older unbound
entry point remains an isolated candidate for existing test fixtures; never
wire it to a hosted execution endpoint. Trusted dependencies (canonical-main
readback, database and App configuration) must be supplied by the server,
not request JSON. Identity is not an owner grant.

No production workflow, environment, endpoint, flag or credential is enrolled
by this change. Before activation, require independently reviewed hosted
transport and enrollment, native PostgreSQL contention evidence, server-owned
single-use intent admission, and separate owner-authorized live forward and
restoration receipts. Do not expose database credentials to GitHub Actions
or enable the legacy unbound path.

### #629: server-owned intent ticket candidate (A6 follow-up)

Migration 0063 adds a short-lived, single-use, exact-intent ticket tied to a
verified owner grant, installation, plan digest, workflow source/run/attempt,
and hashed OIDC token identifier. Issuance is not execution authority and
does not consume the owner grant. Claim requires the matching reserved
attempt; the ticket and 0062 dispatch fence commit atomically. Duplicate
issuance, mismatched identity or plan, expired/revoked authority, pause and
replay fail closed. Only a digest of the ticket is stored. An uncertain
issuance or claim is a hold, never a reason to retry a provider write.

The private coordinator library validates the exact serialized sandbox plan
using the existing passkey binding and independently verifies signed OIDC on
each operation. Installation ID, database and canonical-main observation
are host-owned dependencies. Do not expose this library as an HTTP route
until the trusted host wiring, native PostgreSQL tests and independent
security review are complete. The ticket is confidential and must never
appear in logs, comments, receipts or URLs. The older unbound and
binding-only runtime candidates are not permitted hosted paths.

Remaining: enroll the dedicated workflow/environment and scoped credentials
through reviewed configuration, connect typed reserve/claim/receipt
transport without sharing database credentials, verify live installation
identity, and obtain separate owner grants for the reversible sandbox
forward and restoration. No production route, workflow or flags are
enabled by 0063. Database fixture effects are not production writes.
