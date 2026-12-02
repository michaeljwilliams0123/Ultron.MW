# Ultron — ChatGPT Plugins ↔ Gemini Custom MCP OAuth

## Objective and verified boundary

Reuse the existing project-native MCP resource as the **single** endpoint for two independently authorized clients:

- MCP resource: `https://ultron-mw-cloud.hatchable.site/mcp`
- Protected-resource issuer (from checked-in metadata): `https://hatchable.com/oauth/ultron-mw-cloud`
- Current advertised scope: `project:full` (broad: do not treat as read-only)
- ChatGPT client: ordinary Plugins → Add custom MCP server → OAuth
- Gemini client: Gemini web → Settings → Connected Apps → Custom apps → same MCP URL → OAuth

This is **not** ChatGPT login sharing, Gemini login sharing, an automatic conversation bridge, a private mailbox, or an authenticated agent identity. MCP client names are not execution authority. Both hosts must independently authorize and discover tools. No deployment, paid service, new scheduler, or token bridge is required merely to connect to the same compatible server.

## Provider compatibility gates

1. Confirm the HTTPS MCP resource serves protected-resource metadata for `/mcp`. The existing checked-in `public/.well-known/oauth-protected-resource/mcp` specifies resource and authorization server; deployed metadata is not yet independently verified by this change.
2. Read live authorization-server discovery from the announced **issuer** using its documented metadata endpoint; verify issuer identity, authorization-code grant, PKCE S256, correct resource audience, and valid HTTPS authorize/token endpoints. Do not trust a locally invented metadata object as proof.
3. Gemini currently expects support for MCP protocol `2025-11-25`. Hatchable's generic docs have described `2025-03-26`; do not infer that the project-native endpoint negotiated the newer version until an actual `initialize` response demonstrates it. If unsupported, HOLD and coordinate a Hatchable platform upgrade rather than bypass version checks.
4. Gemini requires Dynamic Client Registration or explicit pre-registered OAuth client credentials in its protected connection UI. The issuer's registration support is **not verified** here. Never commit credentials, send them in PR comments, or reuse ChatGPT's client registration.
5. Confirm authenticated `tools/list` separately in ChatGPT and Gemini. Inspect every tool, in particular `ultron_control` and other admin/write tools; an OAuth session is *not* an owner-signed grant or cloud execution lease. No write or protected production exercise during this connection test.
6. Verify refresh-token availability for persistent linking if the authorization server supports it. Do not assume `offline_access` is available merely because the host requests it.

A pure offline compatibility assessment is implemented in `src/integrations/dual-client-mcp-oauth-readiness.mjs`. Its `READY_FOR_INTERACTIVE_OAUTH` result means that discovery and registration prerequisites allow the consent flows to start. Supply independent OAuth observations, the protocol returned by Gemini initialization, and separate authenticated tool-discovery observations for acceptance review. The evaluator never emits a production receipt.

## Owner's two independent connection flows

**ChatGPT:** Open [Plugins](https://chatgpt.com), add a custom MCP server, name it `Ultron MW Cloud`, provide the endpoint above, choose OAuth, review the tool risk warning, authenticate through the legitimate provider consent page, and verify a bounded read-only tool works in a normal ChatGPT conversation. The setup is subject to the plan and account controls visible in the product.

**Gemini:** Use [Gemini Connected Apps](https://gemini.google.com) on desktop web, choose Add a custom app, provide the same endpoint, and authenticate with its own OAuth consent. If automatic registration is unavailable, configure a separately registered client ID/secret *only in Gemini's protected advanced settings*. Use [Gemini Developer Mode](https://gemini.google.com/devmode) to inspect tool schemas, authentication errors, `initialize` protocol and bounded read-only `tools/call` evidence.

Record **non-secret** run evidence for each client: `client`, `MCP resource`, `issuer`, `protocolVersion`, `tools/list names`, `authenticated read-only tool result`, `timestamp`, and `failure stage`. Redact tokens, cookies, OAuth code, client secrets, account identifiers, grants, and any credential-related URL parameters.

## Acceptance matrix

| Gate | Evidence required | Current status |
| --- | --- | --- |
| Resource endpoint | Checked-in protected resource URL and issuer | Source only |
| Issuer discovery | Current OAuth server discovery + S256 + code flow | NOT VERIFIED |
| Gemini OAuth client | DCR proven, or explicit preregistration | NOT VERIFIED |
| Gemini MCP version | Actual `initialize` negotiating `2025-11-25` | NOT VERIFIED |
| ChatGPT OAuth | Real owner consent, tool discovery + bounded read | NOT VERIFIED |
| Gemini OAuth | Separate consent, tool discovery + bounded read | NOT VERIFIED |
| Shared durable handoff | Existing canonical queue/lease and receipt | NOT PROVEN BY CONNECTION |

**No automatic ChatGPT↔Gemini wake-up is promised.** Each host invokes the same MCP server from its active conversation; asynchronous coordination still uses existing authorized cloud queue and GitHub PR handoff.

## Security and rollback

No project secrets, tokens, browser session credentials, signing keys, or provider OAuth credentials move between hosts. Keep the existing protected-main and signed lease requirements. If either client sees unexpected tool permissions, unlink that client from its native Connected Apps / Plugins UI and leave the other installation untouched. This change creates no new cloud endpoint and does not modify production authorization policies.

## Documentation

- OpenAI: https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt
- OpenAI OAuth: https://developers.openai.com/plugins/build/auth
- Gemini: https://support.google.com/gemini/answer/17209137
- Gemini developer mode: https://developers.google.com/connected-apps/mcp/dev-mode/usage
- Gemini OAuth: https://developers.google.com/connected-apps/mcp/oauth
- MCP authorization specification: https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization
