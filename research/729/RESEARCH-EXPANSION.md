# Neuralese research expansion — 2026-12-08 ET

Status: research proposal only, issue #729. Baseline main b291a92660312c8b44e66fb69a708ccfe7acfb38; prior prototype 056f9a31e684c6b61a99862447b3716e21579c87. Prior issue reports 14 passing local tests and 100 exact fixture roundtrips, with JSON 37,265 bytes vs labeled text 34,323 bytes. Those figures are historical reported results, not rerun in this research pass. No token savings established.

## Research evidence and disposition

| Source | Finding | Ultron decision |
| --- | --- | --- |
| [Translating Neuralese, ACL 2017](https://aclanthology.org/P17-1022/) | Learned agent messages can be interpreted through listener behavior. | Evaluate meaning preservation, not just serialization. |
| [COCONUT, 2024](https://arxiv.org/abs/2412.06769) | Continuous hidden representations support trained latent reasoning. | Research only; requires compatible model internals. |
| [LatentMAS, ICML July 2026](https://proceedings.mlr.press/v306/zou26k.html), [authors' implementation](https://github.com/Gen-Verse/LatentMAS) | Training-free collaboration using model internal state; repository lists Apache-2.0 code license. | Isolated feasibility assessment only; verify model/data licenses and local hardware independently. No latent state transfer into live agents. |
| [LLMLingua-2, ACL 2024](https://aclanthology.org/2024.findings-acl.57/) | Extractive learned prompt reduction; published 2–5x compression and 1.6–2.9x end-to-end speedup under paper conditions. | First efficiency candidate; validate with exact protected fields and no new paid inference. |
| [LongMemEval, 2024](https://arxiv.org/abs/2410.10813) | Tests recall, temporal and cross-session reasoning, updates and abstention. | Adapt synthetic scenarios to repository/task history. |
| [TimlMemBench, EMNLP Oct 2026](https://aclanthology.org/2026.findings-emnlp.507/) | Tests governed memory use, including scope, revision, revocation and provenance. | Add negative cases for stale/revoked or out-of-scope memories before any live retrieval. |
| [Hindsight, ACL 2026](https://aclanthology.org/2026.acl-demo.27/) | Structured memory with recall and reflection. | Evaluate concepts within existing Hatchable ledger, no replacement service. |
| [Mem2ActBench, ACL 2026](https://aclanthology.org/2026.acl-long.370/) | Evaluates use of memory in task-oriented agents. | Add task-state continuity evaluation. |
| [EvalMem, EMNLP 2026](https://aclanthology.org/2026.findings-emnlp.1134/) | Diagnoses failure at different memory operations. | Separate retrieval, selection and generation error reporting. |
| [A2A task lifecycle](https://a2a-protocol.org/latest/topics/life-of-a-task/) | Correlated messages, tasks and artifacts. | Keep current interoperability and authority architecture. |
| [When Latent Agents Lie, preprint June 2026](https://arxiv.org/abs/2606.28958) | Visible text alone is insufficient to verify latent payload integrity. | No opaque operational channels; research artifacts must be isolated from tools and credentials. Transport authenticity is not semantic correctness. |

## Execution sequence (proposed, no runtime activation)

1. Baseline: pin tokenizer/model revision, fixture dataset and existing handoff source. Measure bytes AND model-specific token counts; report model, hardware and reproducible command. Compare equal-information representations only. Do not estimate proprietary model tokenizer costs from bytes.
2. Compression: exact control fields (source/head/base, intent, scope, uncertainty, receipts, authorization and stop/revoke references) remain unchanged and outside compression. Optional background excerpts may be selected or shortened with source citations and original text retrievable. Compare full-text, deterministic source selection and licensed local extractive compression. No auto-execution from generated summaries.
3. Memory: evaluate provenance, exact-revision recall, supersession, temporal ordering, conflicting facts, abstention and denied scope. Keep PostgreSQL authoritative; retrieved memories cannot grant authority. Compare existing lookup with candidate retrieval against an independently authored frozen test set.
4. Genuine latent research: separate offline, synthetic, non-tool-enabled open-model experiment only after hardware, dependency, model/data license and zero-incremental-spend feasibility are established. No hosted ChatGPT/Gemini hidden-state access demonstrated; no production integration or opaque peer channel proposed.
5. Ship decision: independent review, exact-head CI, measured benefit, no critical-fact loss or invalid authority admissions, existing release/rollback controls, and separately verified authorized production effects if any future runtime change is approved.

## Suggested acceptance targets (proposals, not measurements)
- 100% exact preservation of critical control fields, zero false claims of verified effects or new authority on the test set.
- 100% rejection of stale/revoked or out-of-scope authority references; memory never grants authority.
- At least 20% median model-specific token reduction on representative background-heavy cases before considering compression integration; no degradation beyond a predefined held-out task-quality margin.
- Report p50/p95 latency, recall/precision, abstention and false admission, raw bytes and token counts, fixture authorship, exclusions and failures. Include uncertainty and sample-size limitations.
- No new paid service, credentials, model training or production mutation under this research issue. Do not supersede active acceptance blockers.

Build: implement and test baseline measurement first. Ship: do not promote until independently supported. Research sources are publication/abstract and repository evidence, not independently reproduced results; code/model/data revisions and hardware feasibility remain unverified.
