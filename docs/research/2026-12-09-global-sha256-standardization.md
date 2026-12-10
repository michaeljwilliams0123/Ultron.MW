# Repository-wide SHA-256 digest standardization — phase 1

Baseline: PR #739 head e8af6b6bb593268f51a94d7001a6300588e44a17, main 7804a0c73aa689d57c63e8fa1be495ddbdb402ce.

## Contract

- Node crypto hash, HMAC, sign and verify use the canonical digest argument `sha256` when the algorithm is SHA-256.
- WebCrypto uses its own standards-defined `SHA-256` name. JWT/JWS `RS256`, `ES256`, WebAuthn COSE identifiers, GitHub digest prefixes and stored signatures remain unchanged. No normalization of untrusted algorithm input; no algorithm downgrade, padding/encoding/key-type changes or trust-policy changes.
- Preserve independent legacy-alias fixtures as cross-compatibility oracles. The diagnostic intentionally retains its RSA-SHA256 comparison. Hosted Council and release OIDC verifiers are two temporary source exceptions, pending live 18/18 diagnostic verification including canonical RSA, authorized deployment and exact-source readback.
- No new dependency, paid job, credential change, migration or production deployment.

## Inventory and changes

Repository-wide tracked source search found seven ordinary Node aliases, two hosted verifier aliases, and the diagnostic comparison. Replaced exactly one literal in each of:

- scripts/verify-admin-operator.mjs
- scripts/verify-secondary-admin.mjs
- src/computer/github-app-operator.mjs
- src/council-members.mjs
- src/providers/chatgpt-siwc-auth.mjs
- src/security/council-app-installation-diagnostic.mjs
- src/security/crypto_auth.mjs

Added test/canonical-sha256-runtime.test.mjs: tracked JS/TS source literal guard (excludes tests and vendored files; not a complete dataflow analyzer) plus actual RSA-2048 deterministic PKCS#1 signature equality, legacy/canonical cross-verification and altered-message rejection. RED: guard listed all seven call sites. GREEN: 2/2. Targeted 17-suite regression: 129 passed, zero failures/skips after linking the existing local PGlite dependency. The first run had one missing-dependency failure in the isolated worktree; no code defect. Full hosted CI is separate.

SOFA search consulted two generalized queries; no directly applicable Node/Hatchable guidance returned. No SOFA contribution or verification submitted. Primary source: https://nodejs.org/docs/latest-v24.x/api/crypto.html#cryptocreateverifyalgorithm-options.

## Phase 2

After protected integration and authorized deployment of the diagnostic, require live EC and RSA valid/tampered probes, both identifiers where applicable, and exact deployment manifest parity. Only then convert the two hosted OIDC callers, remove the source exceptions, repeat OIDC tests and obtain independently observed production identity and denial evidence. If canonical RSA is unavailable, preserve existing supported aliases and escalate the bridge limitation. Do not declare global runtime completion from local tests.
