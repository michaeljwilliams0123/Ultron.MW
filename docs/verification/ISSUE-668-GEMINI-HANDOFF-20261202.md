# #670 — Gemini handoff remediation, December 2

Responds to comment 7355005845 on prior head a0ab0fb22d539671116bc738234f89d046b165a0. Current base 3b5fc6b88686a02dfe8b56fb1ed360e507258f11; #655 and #652 now merged.

- CI job 143574434879 had five actual failures, all in hatchable-mcp-gitlab-branch-write.test.mjs, due to the exact-byte GitLab CI guard rejecting the earlier 20-minute timeout revision. Reproduced locally. Exact old and new SHA256 pins retained: the new CI bytes differ only by 10m -> 20m. A 30m or changed-trigger fixture remains denied. No generic YAML acceptance or guard bypass.
- Removed the runtime subprocess API entirely from src/local-merge-inventory.mjs. The replacement pure bounded byte parser cannot launch Git; tests obtain real Git objects in isolated fixtures. Production observation remains through authenticated GitHub reads. Local operator-supplied diff is explicitly not proof of ancestry or completeness by itself. Source AST no-known-flow, zero diagnostics; remaining test callback and GitLab guard analyzer uncertainty is not suppressed.
- Moved unshipped merge-enrollment migration to 0058; #659 owns 0057_relay_v3_authorization_dedup.sql. Updated relevant tests. Neither migration applied here.
- Targeted 46/46 and combined 582/582 local tests passed with no failures/skips. Prior independent GitLab retry 3143800029 also failed (script_failure), no successful receipt. Do not rerun automatically until fresh GitHub checks and runner budget are verified.
- #659 independently read at 0074176d9f55b2cc7926e69ac3d612eeb3c66b3f on 3b5fc6b88686a02dfe8b56fb1ed360e507258f11: engineering checks pass, dedicated trusted gate held, draft. No merge, live relay activation or owner impersonation.
- #670 remains draft and must receive independent review and exact-head hosted verification. No live standing authority, migration, permissions, or production acceptance.
