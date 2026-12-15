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
