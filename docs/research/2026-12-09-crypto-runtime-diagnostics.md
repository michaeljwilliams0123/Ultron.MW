# Runtime crypto verification diagnostic — 2026-12-09

## Evidence and scope

- Live Hatchable v191 returned 6 successful and 15 unsupported probes: five algorithm labels (SHA256, SHA-256, ecdsa-sha256, ECDSA-SHA256, ES256), each with three signature encodings. The old RSA-SHA256 probe actually used an EC public key.
- Source baseline: 7804a0c73aa689d57c63e8fa1be495ddbdb402ce. Owner grants and WebAuthn call createVerify('sha256'); Council and release OIDC call createVerify('RSA-SHA256'). Existing protocol-level allowlists are not changed.
- All tested families use the SHA-256 digest. Digest names and protocol/signature-scheme labels are distinct. Node.js documentation (via Context7): https://nodejs.org/docs/latest-v24.x/api/crypto.html#cryptocreateverifyalgorithm-options.
- Exact-main release authorization workflow https://github.com/michaeljwilliams0123/Ultron.MW/actions/runs/48449919962 returned HTTP 403, decision denied, reason council-not-verified. This reached the policy decision; it is not a signature failure or release authorization.
- The revised diagnostic reports the five known unsupported spellings as excluded rather than invoking them. The host has not gained support for those labels. No arbitrary algorithm normalization, trust-policy change, or acceptance of untrusted algorithms is introduced.
- The diagnostic checks canonical sha256 with EC-P256 and RSA-2048, and the legacy RSA-SHA256 identifier with RSA-2048. Each family tests three representations of a valid signature and three tampered-message denials. The disposable RSA private key was discarded; only the public fixture and signature are committed.
- Required bridge failures remain failures; throws and non-boolean returns cannot pass negative probes. The endpoint returns HTTP 503 if any required probe fails. Access remains owner-only GET, no-store, with no mutations or live credentials.

## Architecture

```mermaid
flowchart TD
 A[Fixed public test fixtures] --> B[EC-P256 with sha256]
 A --> C[RSA-2048 with sha256]
 A --> D[RSA-2048 with RSA-SHA256]
 B --> E[Host crypto verification]
 C --> E
 D --> E
 E --> F{Valid signature accepted and tampered message rejected?}
 F -->|All 18 checks pass| G[HTTP 200]
 F -->|Any failure| H[HTTP 503]
 I[Five unsupported spellings] --> J[Reported as excluded, not invoked]
```

## Delivery and acceptance

| Requirement | Component | Owner | Verification |
| --- | --- | --- | --- |
| P-01 Canonical digest compatibility | C-01 diagnostic | Engineering | T-01 EC and RSA SHA-256 vectors |
| P-02 Legacy RSA compatibility | C-01 diagnostic | Engineering | T-02 existing RSA OIDC digest alias with RSA fixture |
| P-03 Fail closed on errors and tampering | C-01 diagnostic | Engineering | T-03 injected bridge error and always-true verifier |
| P-04 Preserve owner gate | C-01 endpoint | Engineering | T-04 non-owner and wrong-method denial |
| P-05 Runtime proof | C-02 approved deployment | Release owner | T-05 live 18/18 expected results, independent source/artifact parity |

RED: all four new tests failed on the old implementation; the expanded RSA canonical-digest checks also failed before their implementation. GREEN: 4/4 focused tests and 104 passed / 3 skipped / 0 failed in 11 related suites. These are local Node tests, not proof of Hatchable host compatibility. Full hosted CI remains required.

Release: protected review and merge, exact-source deployment preflight including capacity and authorization, then invoke the owner-only deployed endpoint and verify all 18 results. If canonical RSA fails on the host, keep the existing OIDC verifier unchanged and escalate the host incompatibility; never substitute an unverified algorithm or hide failures. Roll back this diagnostic-only change through the existing reviewed release mechanism if needed. No live deployment or DB mutation performed for this repair.
