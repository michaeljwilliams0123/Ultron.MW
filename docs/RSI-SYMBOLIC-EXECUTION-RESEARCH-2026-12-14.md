# RSI + Symbolic Execution Research — 2026-12-14

## Context
Ultron self-modification (RSI) outside pure GitHub workflows. Goal: candidate edits from external/local agents, independent evaluation, protected promotion.

## AST Taint Analysis
Static tracking of untrusted data from sources to sinks. Incomplete on dynamic calls and callbacks → unknowns that trigger Council hold.

Current blocker (#785 et al.): callback-analysis-incomplete in council-taint-evidence.

### Propagation rules
- Source → any derived value is tainted
- Assignment, argument, return, field write propagate
- Only explicit sanitizers kill taint
- Sink + tainted data = finding

### Investigation notes
`src/council-taint-evidence.mjs` maps unknowns:
- Callback analysis incomplete
- Dynamic property access
- Unresolved dynamic/tainted call
- Analysis budget exceeded

Edge-shield runtime tests register callbacks that the analyzer cannot model, producing 32+26 unknowns and fail-closed Council.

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

## Self-Source Modification Architecture

### Authority model
| Layer | Permission | Gate |
|-------|------------|------|
| Candidate generation | Autonomous (Codex / Gemini / local Qwen / Grok / non-credit ChatGPT) | Sandbox only |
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
1. Syntax & type — parse + type-check
2. AST taint — zero new unresolved sinks; known callbacks explicitly annotated
3. Symbolic — Z3 proves no path to authority/credential sinks under bounded depth
4. Fuzz — no new crashes; coverage delta recorded
5. Regression — full existing suite green
6. Authorization boundary — no elevation of privilege surface
7. Ledger receipt — durable, signed evaluation record before any promotion request

### Recovery
- Every accepted candidate is a reversible lineage node.
- Automatic restore to last-known-good on post-promotion failure.
- Rejected candidates retained for future mutation seeds.

## Model / agent integration notes (plans)
- Local Qwen via Ollama: $0 path for Builder/Skeptic/Sentinel reasoning.
- Grok (xAI): candidate generation and critique.
- Non-credit ChatGPT / OpenAI normal chat: secondary review lane.
- Google Antigravity (if available): experimental parallel evaluation path; leave as comment-only until proven.
- All external agents write only to sandbox; never hold promotion authority.

## Proposed RSI Loop (Darwin Gödel Machine pattern)
1. Detect / reproduce failure
2. Generate candidate patch (Codex / Gemini / local Qwen / Grok)
3. Symbolic + fuzz + regression evaluation in sandbox
4. Accept → protected promotion
5. Reject → archive lineage

## Council blocking analysis
`ultron/council-7of7` is a dedicated Gate App check from trusted main.
Requires 7/7 proceed + no unresolved unknowns.
Model fallback (0 real invocations) and AST unknowns currently force permanent hold on all open PRs.
P-256 public key is live; owner authorize / signed override are the only immediate escapes.

## Aggressive fix path (ordered)
1. **Immediate unblock** — owner `/council authorize` or signed override on held PRs (docs + 5 functional).
2. **Kill model-fallback hold** — route critical roles to local Qwen; make “model unavailable” advisory when deterministic screen is clean.
3. **Fix AST unknowns** — static rewrite of edge-shield callback registration; explicit allow-list annotation for known-safe runtime test paths; re-run exact-head Council to zero unknowns.
4. **Hardening** — one-click owner authorize via existing auto P-256 workflow; keep security-sensitive paths requiring explicit step-up.

## Immediate blockers
- Council 7-of-7 gate on unclassified source findings
- Factory Bridge native loader still broken (v0.1.4 published)
- Model fallbacks in Council (0 real invocations)

## Status of this document
Session capture 2026-12-14/15. Documentation only; no runtime or credential changes. PR #793.
