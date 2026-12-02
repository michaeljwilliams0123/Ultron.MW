# Destiny cloud observation (Mahoraga port)

Source: Mahoraga [codex-connection-identity.mjs](https://github.com/michaeljwilliams0123/mahoraga/blob/6a73f1ce4a98ae420eec172f5798011fb21218f1/src/codex-connection-identity.mjs).
Ultron keeps the stable destiny-codex author, existing GitHub admission,
C03 verifier and completion ledger. This port adds unique probe matching
and environment/reference correlation without importing the donor's
routeVerified assertion or copying credentials or signing keys.

## Account-side readback

Use the intended authenticated Codex profile. On Windows the existing
isolated profile can be selected with CODEX_HOME in a process-local shell.
Check login status before any cloud command. Do not fall back to the primary
profile, or change login state as part of this probe.

Pass the complete JSON cloud-task inventory to the read-only script:
`codex cloud list --json --limit 20 | node scripts/destiny-cloud-observation.mjs PROBE_ID EXPECTED_ENVIRONMENT_SHA256`.
If pagination is indicated, reconcile all pages before submitting the complete
inventory. The expected environment fingerprint must come from an independent,
authorized observation, not from the candidate task or a different account.
No raw task ID, title, summary, environment identifier or credential is printed.
An unavailable, ambiguous or mismatched observation stops the probe.

## Acceptance

Correlation is not provider-origin or account identity attestation. The existing
signed C03 receipt verification and independent database readback remain
mandatory; no route enrollment, dispatch, paid API fallback or release authority
is granted by this module. Record actual cloud task completion, signer evidence,
and independent C03 readback separately.

Focused: node --test test/destiny-cloud-observation.test.mjs test/destiny-executor-attestation.test.mjs test/codex-lane-evidence.test.mjs
