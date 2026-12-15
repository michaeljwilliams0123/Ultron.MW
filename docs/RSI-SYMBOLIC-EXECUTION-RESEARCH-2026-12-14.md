# RSI + Symbolic Execution Research — 2026-12-14

## Context
Ultron self-modification (RSI) outside pure GitHub workflows. Goal: candidate edits from external/local agents, independent evaluation, protected promotion.

## AST Taint Analysis
Static tracking of untrusted data from sources to sinks. Incomplete on dynamic calls and callbacks → unknowns that trigger Council hold.

Current blocker (#785 et al.): callback-analysis-incomplete in council-taint-evidence.

## Taint Propagation Rules
- Source → any derived value is tainted
- Assignment, argument, return, field write propagate
- Only explicit sanitizers kill taint
- Sink + tainted data = finding

## Symbolic Execution
Treat inputs as symbols; build path constraints; solve with SMT solver. Proves reachability of sinks or verifies invariants without concrete runs.

Engines suitable for Node/JS:
- ExpoSE / Jalangi2
- Custom lightweight engine preferred over LLVM-based (KLEE, angr)

## Z3 / SMT-LIB Integration
Node binding (z3-solver or WASM). Convert candidate AST paths + Ultron invariants to SMT-LIB.

```smt
(declare-fun x () Int)
(assert (> x 0))
(check-sat)
(get-model)
```

Unsat → safe under explored constraints; sat → concrete counter-example.

## Fuzzing
- Coverage-guided (AFL++ / libFuzzer on instrumented Node)
- Mutation of repair inputs + ledger state
- Differential old vs new
- Grammar-aware for prompts/tools

Crashes and new coverage feed evolutionary memory; reject patches that enlarge crash surface.

## Self-Source Modification Architecture (material size)

### Authority model
| Layer | Permission | Gate |
|-------|------------|------|
| Candidate generation | Autonomous (Codex / Gemini / local Qwen) | Sandbox only |
| Source edit | Write to isolated workspace | Exact-head receipt |
| Test generation & execution | Autonomous | Regression + adversarial suite |
| Symbolic / taint / fuzz evaluation | Autonomous | Independent solver + coverage evidence |
| Promotion to main | Protected | Council 7-of-7 + owner receipt |
| Credentials / spend / production runtime | Owner-only | Never autonomous |

### Workspace layout
```
self-mod/
  candidates/     # immutable snapshots of proposed patches
  evaluation/     # symbolic traces, Z3 models, fuzz corpora
  lineage/        # accepted + rejected histories (evolutionary memory)
  recovery/       # last-known-good restores
```

### Evaluation pipeline (must pass all)
1. **Syntax & type** — parse + type-check
2. **AST taint** — zero new unresolved sinks; known callbacks explicitly annotated
3. **Symbolic** — Z3 proves no path to authority/credential sinks under bounded depth
4. **Fuzz** — no new crashes; coverage delta recorded
5. **Regression** — full existing suite green
6. **Authorization boundary** — no elevation of privilege surface
7. **Ledger receipt** — durable, signed evaluation record before any promotion request

### Recovery
- Every accepted candidate is a reversible lineage node.
- Automatic restore to last-known-good on post-promotion failure.
- Rejected candidates retained for future mutation seeds.

## Proposed RSI Loop (Darwin Gödel Machine pattern)
1. Detect / reproduce failure
2. Generate candidate patch (Codex / Gemini / local Qwen)
3. Symbolic + fuzz + regression evaluation in sandbox
4. Accept → protected promotion
5. Reject → archive lineage

Authority boundaries remain owner-controlled for credentials, spending and production runtime.

## Immediate blockers
- Council 7-of-7 gate on unclassified source findings
- Factory Bridge native loader still broken (v0.1.4 published)
- Model fallbacks in Council (0 real invocations)

## Next aggressive steps
- Static rewrite of callback registration sites
- Pin analyzer allow-list for known safe edge-shield paths (owner receipt)
- Owner-signed override of Council hold after independent verification
- Wire Z3 + ExpoSE into the existing autonomous repair workspace
- Implement the self-mod workspace and evaluation pipeline above as the first concrete RSI capability
