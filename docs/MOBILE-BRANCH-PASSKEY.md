# Mobile owner authorization for the GitHub branch canary

Goal: from iPhone Safari, review one exact $0 GitHub branch plan, approve with an existing enrolled passkey, and receive verified execution evidence. No desktop signing key transfer or manual JSON.

This first slice adds a source-only WebAuthn challenge/reservation primitive and PostgreSQL regression tests using real ES256 signatures. It is not exposed by any endpoint, does not replace signed grants, does not execute GitHub writes, and is not deployed. Do not apply the migration in isolation to claim availability.

## Remaining implementation gates

1. Extend the dedicated branch executor to accept only a module-authenticated passkey reservation, never a caller-supplied grant object. Recheck the exact credential (not merely any enrolled credential), expiry, source SHA, operation digest, current profile and stop version, and $0 budget before every mutation. Preserve the existing signed-envelope path and immutable execution ledger.
2. Add owner-only same-origin prepare/submit routes; canonicalize the plan server-side, verify current main and CI, bind one challenge to one credential, consume it atomically, and reuse the existing provider lineage, reconciliation, and audit pipeline. Never retry an uncertain write.
3. Add mobile Safari UI using navigator.credentials.get with userVerification required, displaying exact branch and source before approval. No private JWK or signed JSON in clipboard or storage. If no enrolled credential is available, stop; first enrollment or recovery retains the existing trusted-device authorization.
4. Prove cancellation, expired challenge, replay/concurrency, cross-operation substitution, revoked exact credential, changed source/profile/stop, lost acknowledgments, no provider writes before authorization, and preserved legacy signed grants. Run hosted CI and independent review before merge. Apply migration and deployment through the normal protected process, verify source/deployment parity, then run one owner-approved canary on the iPhone and independently match GitHub ref, commit ancestry, PostgreSQL receipt and audit digest.
5. No automatic deployment, merge, paid fallback, broad authority, or Destiny Work account binding change. The initial passkey bootstrap is not removed.
