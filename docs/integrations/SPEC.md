# SPEC — Existing Ultron MCP, two OAuth clients

## Value proposition
Connect ordinary ChatGPT Plugins and Gemini Custom Apps to one existing Ultron project-native MCP resource, with no new broker, subscriptions, schedules or token sharing. The owner wants both assistants to access scoped tools and coordinate through existing canonical GitHub/cloud mechanisms rather than mirrored mailboxes.

## Conversational benefit
The owner can invoke source-defined Ultron tools in either assistant's ordinary chat. An LLM interprets a bounded request and produces a tool call; the project MCP server supplies data and executes only operations permitted by existing owner authority, leases, stop profile and receipts.

## First view and flows
No custom UI view is needed. Each host already provides its own Plugins / Connected Apps OAuth setup. Flow: enter the same HTTPS MCP resource separately in each host -> authorize with independent OAuth client identity -> discover tools -> execute a read-only canary -> persist non-secret acceptance evidence.

## Product context
Existing project resource: https://ultron-mw-cloud.hatchable.site/mcp
Existing OAuth issuer: https://hatchable.com/oauth/ultron-mw-cloud
ChatGPT custom MCP and Gemini Custom Apps support OAuth; live eligibility and platform capability are not assumed.
Google currently requires MCP protocol 2025-11-25 for connected apps. Generic Hatchable documentation described 2025-03-26 support. Live compatibility requires an exact protocol negotiation proof.

## Scope
Included: client setup contracts, metadata/protocol/readiness checks and reproducible tests. Excluded: host sign-in automation, private credential handling, new endpoint deployment, automatic wake-up, GitHub merge, independent Council identity claims and permission expansion.

## Acceptance
- Fail closed for resource / issuer mismatch, incomplete PKCE, missing newer Gemini protocol or absent authenticated discovery.
- Keep distinct ChatGPT and Gemini OAuth registrations; never equate sessions or use tokens from one as another's credentials.
- Tests pass and source links document owner-side interactive sign-in.
- Production acceptance withheld until both actual OAuth flows and protocol negotiation have independently verified non-secret receipts.

## Decision
Reuse project-native Hatchable OAuth and MCP. Do not implement an OAuth proxy because it would create a new security principal and token custody; upgrade underlying host version support or manually register clients through approved provider UI if compatibility gaps are confirmed.
