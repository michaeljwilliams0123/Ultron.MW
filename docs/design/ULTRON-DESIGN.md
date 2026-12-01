# Ultron / operational workspace
## Design intent
An owner-operated assistant, not a dashboard with a chat widget. One canonical Hatchable interface. The existing Council Room is the home; operations appear on demand. No additional host, paid inference, authentication surface, or new source of truth. Design variance 4/10, motion 2/10, density 4/10. Neutral system fonts with restrained teal used for action and focus, not for unverified success.

## Tokens
- canvas #FAFAFA; surface #FFFFFF; text #202124; secondary #58616B; border #DFE2E5; sidebar #24262A; sidebar text #E1E3E6; action #17695E; selection #E7F2ED.
- system sans, mono for exact SHA/receipt. Body 16px chat, 14px operations, 12px metadata; headings 26/22/16. 1.65 chat line height; 75ch reading width.
- 4/8/12/16/24/32 spacing, 8px controls, 12px panels, 22px composer, pill only for compact actions. Focus 3px teal; light teal on dark sidebar. 44px targets on mobile. No external fonts or animation libraries.
- Responsive: desktop rail 248–252px, content 880px max chat; <=800px modal drawer; <=480px remove redundant breadcrumb, wrap controls; short viewports allow document scrolling. Safe area and 100dvh.
- Motion: 120–180ms opacity/transform only for purposeful transitions, no infinite decoration. Reduced-motion removes animation and smooth scrolling, forced-colors focus uses system Highlight.

## Screen contracts
1. Conversation: header title + conversation menu; owner authentication status; message log; composer, context disclosure, voice if browser supports it; Activity and Settings secondary. Draft survives show/hide. Do not intercept normal typing, IME, paste, or keyboard shortcuts. Source and receipt links stay reachable.
2. Activity: existing durable task readback, approval queue, job state, receipts, exact target. Separate requested/admitted/running/provider-acknowledged/verified/reconcile-required/failed. Only verified readback earns Verified. A signed transport is not operation authority. Keep idempotency key and exact source revision accessible.
3. Settings: links to Connections, Agent federation, GitHub App verification, release authorization, owner passkeys, Cloud controls, repair and monitoring. Provider cards: disconnected/configured/observed/verified; last observed timestamp; permissions scope; no secrets exposed. Hugging Face Model Lab stays read-only; no paid inference trigger.
4. Monitoring: Cloudflare queue/workflow state, Hatchable execution and durable evidence, GitHub main/checks, Composio provider status. Show stale/unavailable separately from offline; manual refresh with last observed time. No high-frequency polling added.
5. Approvals: show exact repo, head/base SHA, operation, payload digest, target, expiration, profile/stop version; distinguish prepare, owner sign, submit, independent readback; no automatic retry on ambiguity; no approve-all or policy bypass. Existing WebAuthn same-origin flows unchanged.
6. Workspaces/learning/workbooks: preserve native actions; make data empty/error/loading truthful; limit long code and identifiers to local scroll or wrap. No hidden state-changing action behind cosmetic controls.

## Stitch screen brief
Generate only the above screens, one reusable shell and component set. Use monochrome hierarchy and one action accent. Prioritize conversation and pending decisions, not decorative metrics or gradients. Render realistic example content explicitly labeled as sample. Do not invent live receipts, model votes, connected providers, or autonomous execution. No external fonts, oversized hero, glass effects, animation dependency, or second app. Match existing route names and control IDs. Existing server enforcement remains authoritative.

## Technical acceptance (before promotion)
- widths 320, 375, 390, 768, 800, 801, 1024, 1440; short viewport 390x500; landscape, 200% text zoom, keyboard open, long 6000-char draft, long SHA and URL, large messages; no root horizontal scroll.
- keyboard only: skip target, drawer initial focus, inert background, Tab/Shift+Tab trap, Escape and backdrop close, focus restore, resize across breakpoint, dialogs close, composer keyboard and IME; reduced motion; forced colors; accessibility tree and contrast AA; iOS Safari real device passkeys.
- authenticated + anonymous + expired session; loading, empty, network offline, timeout, 401/403/429/503, partial provider data, stale receipts. Never relabel a failed/missing proof as success. Do not retry mutation automatically. No client credentials.
- unchanged endpoints/authority; existing passkey/receipt tests; signed source manifest parity; hosted Verify and protected review. Deploy only after Gemini creates the PR, checks pass and authorized release receipt is verified. Verify browser on deployed revision; rollback through prior signed release if needed.
- no new recurring requests, runtime compute, external font calls or paid operations; measure transferred bytes and requests before/after and retain 400 bandwidth target as configured.

## Wave 1 implemented
Shared shell, drawer focus and isolation, palette/font request removal, narrow-screen content, message live region, settings discoverability, truthful configured routine. The mocked DOM suite checks seven drawer regressions. Full browser and accessibility checks still required. This is a candidate source branch, not a deployed redesign.
