# Grok P-256 Relay v3 signing enrollment — 2026-12-12

Status: **LOCAL CRYPTOGRAPHIC ACCEPTANCE PASSED; CLOUD STAGING ENROLLMENT HELD**  
Controls: [Issue #761](https://github.com/michaeljwilliams0123/Ultron.MW/issues/761), [PR #760](https://github.com/michaeljwilliams0123/Ultron.MW/pull/760) and [PR #762](https://github.com/michaeljwilliams0123/Ultron.MW/pull/762).

## What was verified

On the authorized owner Windows device, `grok-private.pem` and `grok-public.jwk.json` were created locally with Node's `prime256v1` EC algorithm. A separate verification independently confirmed both files exist, contain matching P-256 public-key coordinates, and the public file has no private `d` field. The private key is ACL-accessible only to the owner, Administrators and SYSTEM; no private-key material was transmitted to a connector, issue, repository or cloud provider.

The sanitized public-key SHA-256 fingerprint recorded during local source verification was `008bbc6daa3e02d19619a6bde85a2b808d5787287be506ee5c944667b2158ba9`. This is a **public identity fingerprint**, not an authorization token.

## New implementation

- `scripts/relay-v3-grok-signer.mjs` implements a pure, network-free signing adapter for the existing `ULTRON-WEBHOOK-v3` protocol. It accepts an in-memory P-256 private KeyObject and signs the exact method, path/query, raw body SHA-256, timestamp, nonce and agent identity using ECDSA SHA-256 IEEE P1363.
- The adapter signs only the four existing relay routes, enforces the current method/body restrictions, and has no model API, GitHub write, network send or owner-authorization capability.
- `scripts/verify-local-grok-signer.mjs` checks the two files through environment-provided **file paths**, verifies a real local signature, then prints only `{algorithm,curve,localSignerVerified}`. It must not be run with private key contents as arguments.
- `test/relay-v3-grok-signer.test.mjs` uses synthetic test keys and the actual v3 Worker with in-memory D1-compatible SQLite to verify the complete signed ingress, negative authentication and independent readback contract.

## Secure owner-host verification (no upload)

Use the locally installed Node runtime from an authorized PowerShell session in the repository root:

```powershell
$env:ULTRON_GROK_PRIVATE_KEY_FILE = Join-Path $HOME 'grok-private.pem'
$env:ULTRON_GROK_PUBLIC_JWK_FILE = Join-Path $HOME 'grok-public.jwk.json'
node scripts/verify-local-grok-signer.mjs
node --test test/relay-v3-grok-signer.test.mjs
```

**Do not print, paste, upload, or commit** `grok-private.pem`, the raw signed request headers, or any xAI API key. The xAI `xai-` API keys are model-access credentials, not cryptographic webhook signing keys.

## Remaining live deployment gates

1. Identify the **actual authorized Grok signer process** and enroll the private key **there** through an approved secret store. Having the file on the Windows computer alone does not make Grok or xAI send signed requests.
2. Recover or independently enroll **three distinct** valid public EC P-256 JWKs for ChatGPT, Gemini and Grok in the v3 **staging** registry. The existing v2 two-agent registry is not sufficient; the existing v3 active version's `AGENT_PUBLIC_KEYS` secret is unreadable. Do not blindly overwrite that active secret with a partial or mixed-environment registry.
3. Use Cloudflare's approved versioned, secret-staging mechanism without switching production traffic; confirm active-version, script-level persistence, intended D1 binding and route isolation. **A normal `wrangler secret put` can cause a deployment**, so don't run it against the current target without an explicit rollback and target policy.
4. Exercise signed Grok `GET /events` and `POST /relay` against the isolated deployed v3 staging Worker, verify independent D1 readback, replay denial, wrong-key denial, cross-agent identity isolation and negative owner-authority tests.
5. Run exact-head CI, independent review, release receipt and explicit cutover approval. Preserve Hatchable production database authority, live Worker versions, incident-pause build settings, and the $0 incremental paid spend constraint.

**No active Cloudflare `AGENT_PUBLIC_KEYS` change, live signing request or staging Worker deployment is implied by this branch.** All tests to date are local and do not demonstrate Grok sender connectivity.
