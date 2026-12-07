# Mobile owner authorization for the GitHub branch canary

Goal: from iPhone Safari, review one exact $0 GitHub branch plan, approve with an existing enrolled passkey, and receive independently verified execution evidence. No desktop signing key transfer or manual JSON.

## Candidate implementation (not deployed)

PR #708 adds the operation-specific WebAuthn challenge and atomic branch reservation, narrow schema migration 0059, exact-credential guarded execution through the existing master pipeline, an owner-only same-origin POST route, and mobile controls in the existing owner console. The original signed-envelope path stays available. The new endpoint checks exact current-main CI on both prepare and submit and is disabled unless ULTRON_GITHUB_BRANCH_PASSKEY_ENABLED is explicitly set to the string true. No configuration or production profile is changed by this PR.

## Release and phone procedure

1. Finish exact-head regression, security and independent review; protect the legacy signing path. Validate cancellation, expired challenge, concurrent replay, cross-operation substitution, exact credential revocation, changed source/profile/stop, lost acknowledgment and no provider writes before authorization. Browser/device acceptance is separate from simulated tests.
2. After protected merge, deploy reviewed source and migration together using the existing Hatchable release procedure; verify source/deployment parity. Only then explicitly enable the mobile route with owner approval. Keep the feature disabled if any gate fails.
3. On Safari open https://ultron-mw-cloud.hatchable.site/passkey-owner.html#github-branch-canary. Sign in as owner; check release readiness, prepare one branch, choose an enrolled passkey available to the iPhone, prepare mobile passkey approval, then tap Authorize with passkey. Verify exact branch and source SHA before approving.
4. If authorization is canceled before submit, no write occurs; a new challenge may be prepared. After a possible submission, reconcile the same operation, never repeat a write. If no reservation can be established, inspect the ledger before preparing another request. Correlate GitHub ref, commit parent/tree and operation digest with PostgreSQL receipt and independent audit.
5. If no enrolled credential is available on the phone, initial enrollment or recovery still requires the existing trusted-device bootstrap. Face ID availability alone does not confer authority.
6. No automatic merge, deployment, paid fallback, broad authority, or Destiny Work account binding change. A successful branch canary is not blanket production acceptance.
