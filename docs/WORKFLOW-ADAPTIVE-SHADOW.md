# Adaptive workflow module projection

The existing workflow shadow tool now accepts a local exact-head inventory:

```sh
node scripts/workflow-shadow.mjs --module-plan-json inventory.json
```

Inventory fields: `baseSha`, `headSha` (distinct lowercase 40-hex SHAs),
`inventoryComplete` (boolean), `changes` (array of
`{path,status}` with added/modified status), optional `requestedModules`
(dense array of at most 64 entries drawn from A, B, C). Example:

```json
{"baseSha":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","headSha":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb","inventoryComplete":true,"changes":[{"path":"README.md","status":"modified"}]}
```

A = preflight, B = source/regression, C = governance/configuration.
An intentionally narrow documentation and observability classification is
used for initial measurement; unknown paths, deletions, renames, incomplete
inventories and malformed requests select all modules without reduction.
Manual module requests only add work. A valid result binds the normalized
inventory, requested modules, selected modules and base/head to a SHA-256
digest. Invalid inventories have no digest.

This is advisory shadow evidence, not an execution or permission decision.
The caller must independently establish inventory provenance and completeness.
Keep existing CI checks, trusted Council, OIDC filenames and promotion
controls intact. No workflow or trigger is added. Before enforcing a reduced
plan, require dependency closure, exact-head historical replay, independent
security review and verified required-check compatibility. No branch or
resource may be deleted from this projection.
