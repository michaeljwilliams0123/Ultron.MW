# Council source coverage: PR #613

## Evidence

- [Trusted main workflow](https://github.com/michaeljwilliams0123/Ultron.MW/blob/bbe2129f868896683575147671fc1e42fbb99b03/.github/workflows/council-required-status.yml) truncates the exact-head inventory to twelve code files.
- [Trusted AST scanner](https://github.com/michaeljwilliams0123/Ultron.MW/blob/bbe2129f868896683575147671fc1e42fbb99b03/src/council-taint-evidence.mjs) independently caps per-call analysis at twelve; [adaptive gate](https://github.com/michaeljwilliams0123/Ultron.MW/blob/bbe2129f868896683575147671fc1e42fbb99b03/src/council-adaptive-governance.mjs) requires exact inventory equality and no material or unknown findings.
- [PR #613 trusted run](https://github.com/michaeljwilliams0123/Ultron.MW/actions/runs/46291175099) reported source-screening-incomplete; 13 code candidates, 12 analyzed. [App check](https://github.com/michaeljwilliams0123/Ultron.MW/runs/141435024147) failed even though the workflow job completed.
- SOFA search surfaced an analogous artifact coverage-loss report (not a direct fix for this scanner). No third-party code was adopted.

## Proposed fix and boundaries

Scan in existing twelve-file batches, aggregate exact path coverage, reject duplicates and missing/parse-error source, and keep all finding reports. Bound total inventory at 80, matching the trusted workflow's existing PR patch-context ceiling. Larger inventories stay incomplete. No threshold, role vote, authorization, finding disposition, required check, signing rule, or release permission changes. Source stays exact-head and is parsed as data. A completed scan is not a clean scan. The existing gate still rejects findings and unknowns.

## Verification

An isolated JavaScript boundary harness reproduced 12/13 incomplete and passed eight aggregate cases using a test double for the parser. Native Node regression cases are included; hosted Verify and the independent trusted Gate App are required. This branch must land through ordinary protected review before #613 can be reevaluated against trusted main. Other governance and model findings remain independent.
