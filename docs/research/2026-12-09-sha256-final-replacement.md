# SHA-256 standardization — hosted runtime and final replacement receipt

Baseline: main 7804a0c73aa689d57c63e8fa1be495ddbdb402ce; PR #739 head b110fd5783f2fe2c7cff1e7b65784498263818a1.

## Hosted execution evidence
Hatchable v191 remains live. The isolated REPL rejected the Node crypto dynamic import ("Not supported"). The documented run_function path executes latest written code for a registered route. Temporarily staged only the public-fixture diagnostic from the exact PR head, verified its content against GitHub, invoked the owner-only registered route, and restored the original staged file. Staged candidate SHA-256: 0229dda94cde59c53bec924114040c1f3f7d1552a46ff9cb7b8aec64314c6234. Restored original hash: e6143697d89c190daaf19961094fef145e9855ba4a09cdeddc0ca0c5d026f0fa (verified equal). No deployment or database mutation was requested through this probe.

HTTP 200, 25 ms, 18/18 passed; six each EC-P256 canonical sha256, RSA-2048 canonical sha256, RSA-2048 legacy RSA-SHA256; each family accepts three valid signatures and rejects three tampered messages. The actual host's bridge supports canonical RSA. This does not establish live deployed candidate source parity or end-to-end production OIDC identity.

## Controlled final replacement
Removed the two temporary source guard exceptions first: RED correctly identified both call sites. Scanned tracked JS/TS source, requiring the replacement inventory to equal exactly these two files with one matching createVerify call each:
- cloud/hatchable/lib/council-oidc.js
- cloud/hatchable/lib/github-oidc-release-identity.js

Replaced only createVerify('RSA-SHA256') with createVerify('sha256'). GREEN: all 82 targeted OIDC, release policy, diagnostic and source guard tests passed; zero failed/skipped. No JWT header, key validation, padding, claims, digest prefix, signature bytes, WebCrypto algorithm, DB state, migration or config changes. The diagnostic intentionally retains the historical alias comparison as an independent oracle. No new dependencies or paid jobs. Scope: tracked JS/TS literal call sites; not arbitrary dynamic values or all external code.

Cloudflare reference: https://developers.cloudflare.com/workers/runtime-apis/web-crypto/ confirms WebCrypto's SHA-256 API name is distinct from Node crypto. No Cloudflare deployment/config change required.

## Ship gate
Hatchable baseline dry run returned 0 errors/warnings (72 APIs, 66 migration files, next v192); this was NOT the final artifact's preflight. Ultron cloud connectivity returned github-http-403, so cloud-side GitHub observations remain unavailable; direct GitHub independently verified main and PR head. Do not infer the 403 is a digest defect.

Require exact-head hosted CI, protected merge, merged-main workspace parity, fresh preflight and owner-authorized deployment. Validate the actual live manifest, owner-only diagnostic, public denial, signed OIDC release/council receipt and relevant replay/denial behavior; use previous v191 artifact as known release baseline, subject to existing rollback/migration policy. If a required crypto probe fails, stop release; do not bypass identity checks. No direct production deploy, self-approval or policy change.
