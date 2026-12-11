# Council room scope acceptance — 2026-12-10

Live v191 owner-context POST created isolated room chat-20261210-1743-4a11-8b00-000000000001. Message 132, job 131, task 13846 completed on first attempt with seven template responses and recorded paidCents=0. Identical replay returned 200 with no new task, conflicting replay 409. Independent PostgreSQL readback confirmed one joined record.

Defect: message context explicitly set includeMahoraga=false, but result contained a private repository observation. The keyword-only decision detector also produced two non-executing cards from a negative instruction. The cards were not approved or executed.

Fix: enforce the explicit repository opt-out before credential access; compute summary from successful observations, not hard-coded evidence claims. Store requested repository scope for new messages. Preserve old false-scope message replay through a narrow legacy context match. Explicit advisoryOnly=true suppresses decision cards and forces fast local template mode even if deep is requested; absent/false preserves prior behavior. No automatic natural-language negation inference, no changed owner permissions, no migrations. Existing historical records remain intact.

RED: opt-out attempted private config access (1 versus expected 0); new structured advisory and scope persistence tests failed. GREEN: 62 focused tests, plus one isolated PGlite real SQL regression covering legacy replay, scope change conflict, new advisory admission and no duplicate job/task. 19 runtime mirror pairs verified. Hosted CI, protected merge, deployment and fresh live acceptance remain required.
