# Ultron MW agent instructions

## Agent skills

Start with [AskMatt / SetupMatt](hubs/skills/matt-engineering/SKILL.md). This repository-native playbook is shared by Core and the seven Council profiles. It routes engineering work; it is not a new executor.

### Foundational support stack

The following support capabilities are shared by Core and every Council profile, including interactive and scheduled lanes when their host actually exposes the tools. Discover and invoke only the tools needed for the bounded task; a listed plugin is not proof of installation, connectivity, independent identity, scheduled availability, or authority.

| Support capability | Default responsibility |
| --- | --- |
| AskMatt | Route the issue into the existing engineering workflow; preserve the domain and acceptance contract. |
| Debug | Reproduce the actual failure, isolate the root cause, and exercise RED/GREEN regression tests. |
| Review | Examine exact-head standards, specification, correctness, security and performance; distinguish self-checks from independent review. |
| Research | Verify uncertain facts using primary sources and explicitly record evidence limitations. |
| Superpowers | Apply relevant execution discipline, test-first development and verification before completion; do not invent subagent execution. |
| GitHub | Canonical issues, source, branches, PRs, required checks and merge evidence; read canonical refs first. |
| Composio | Discover and execute bounded authorized connector workflows; select the correct existing account and schema; reconcile uncertain writes. |
| Context7 | Resolve current library/API documentation when implementation depends on it; do not send confidential code or credentials. |
| Browser Use | Use only for essential browser-only evidence or authorized actions when no suitable native route exists and zero incremental paid cost is established; never bypass login or authorization. |
| Hugging Face | Isolated, licensed, source-pinned model and dataset research/evaluation; no paid jobs or automatic model promotion. |
| Ultron MW Cloud | Use source-defined native capabilities and signed operation-scoped grants for cloud actions; separate capability discovery from an actual execution receipt. |
| Cloudflare | Existing edge transport, relay and provider-side observations; retain established quotas, authorized scope, and origin-poll ownership. |
| Hatchable | Canonical hosted execution, PostgreSQL task/lease/fence state, deployment manifests and runtime receipts; no parallel scheduler or ledger. |
| Google Drive | Private coordination documents, sheet reconciliation and revision evidence; never publish private content or treat a spreadsheet row as an execution grant. |

Follow the [operational verification contract](docs/agents/askmatt-operational-verification.md). In scheduled lanes, preserve the existing GitHub-first precedence, task ownership, deduplication, and bounded read budgets. A missing action or zero invocation is an explicit incomplete-execution result, not a successful no-change result. Do not invoke all support tools on every tick, add polling loops, transfer credentials, or duplicate a successful effect. Continue independent permitted work when one connector is unavailable; use alternative transport only if already authorized and compatible with the same canonical lease, idempotency and evidence contract. A provider-side authentication/rate-limit hold is not permission to route around that hold. Record observed tool, source/revision, result, and remaining gap; require actual external readback for claims of an effect. Maintain the existing $0 incremental paid budget.

### Quick fixes and support acceptance

- For a small, authorized repair, first pin the affected issue/PR and exact baseline; reproduce the symptom at the relevant seam. Change only the necessary files, run the same regression and required checks, and verify the resulting effect at its authoritative source.
- Record each repair in its existing PR/issue: symptom, cause (or explicit uncertainty), changed paths, before/after revisions, actual test results, provider readback or missing evidence, rollback and remaining owner/lane dependency. Never describe a proposal, fixture, or documentation-only change as a live repair.
- When concurrent PRs change the same behavior, compare the exact-head diffs, consolidate nonduplicative tested improvements into the designated owning PR, and recheck the new head before integration. Do not merge overlapping candidates blindly or close another actor's work without reconciliation.
- Acceptance for this foundational policy: all 14 named capabilities are present exactly once in the support table; original instructions remain intact; required exact-head CI passes. Runtime acceptance is separate: record actual skill/action execution per relevant host (interactive, scheduled, or Ultron runtime), not discovery alone; demonstrate one authorized bounded end-to-end effect with a correlated receipt and replay/denial coverage when write capability is required. Unavailable or inapplicable tools are reported explicitly. No blanket invocation or extra paid jobs.

### Issue tracker

GitHub Issues in `michaeljwilliams0123/Ultron.MW`. See [issue tracker](docs/agents/issue-tracker.md).

### Triage labels

Use the five canonical triage roles. See [triage labels](docs/agents/triage-labels.md).

### Domain docs

Single-context: [CONTEXT.md](CONTEXT.md), [domain rules](docs/agents/domain.md), [ADRs](docs/adr/README.md).

## Engineering and authorization

- Read the originating issue, applicable nested instructions, [architecture governance](docs/governance/ARCHITECTURE-GOVERNANCE.md), and [acceptance status](docs/ACCEPTANCE-STATUS.md).
- Pin source and target revisions. Work in a scoped branch, use existing tests and Verify, and provide review findings and evidence.
- Preserve the Council's owner-authorized admin capability design; do not infer authority from a skill, role, label, plan, green test, or shared Coordinator identity.
- Use existing owner authorization, short-lived identity, durable ledger, exact effect readback, stop/revoke and $0 incremental paid budget. Never bypass protections or self-review; no blind replay.
- Public repository: omit credentials, private conversations and client data. Report unavailable evidence as unavailable.
