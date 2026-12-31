# Ultron.MW

Ultron is a single-owner workspace for discussing objectives with a seven-role Council, running repository tasks, and reviewing the results. A typical first task is to inspect GitHub’s current `main` commit. Ultron returns a receipt with the revision it observed and the Actions run that checked it.

**[Open the Council Room](https://ultron-mw-cloud.hatchable.site/council-room.html)** · [Run a repository task](https://ultron-mw-cloud.hatchable.site/workspace.html) · [View cloud controls](https://ultron-mw-cloud.hatchable.site/index.html?controls=1)

## Use the hosted workspace

Sign in to the Council Room with the owner account to start or resume a conversation. Use **Activity** to inspect Council jobs and **Settings** to reach connections, owner passkeys, monitoring, and repair tools. Seven fixed cognitive profiles contribute to planning and review. They are Builder, Skeptic, Steward, Predictor, Generator, Sentinel, and Companion. The owner authorizes actions that require approval.

### Try a read-only task

1. Open the **Brain** tab in the [hosted workspace](https://ultron-mw-cloud.hatchable.site/workspace.html).
2. Enter `/repo inspect` and select **Run read-only task**. GitHub opens a prefilled task issue. Review it and submit it using the repository owner account.
3. Return to the issue for the bot’s receipt. Follow its Actions link to see the run, and compare the reported repository SHA with the commit you wanted to inspect.

The hosted task runs on GitHub Actions, so your computer can be offline after submission. Other read-only commands include `/help`, `/system status`, and `/learning status`. Task issues, comments, and PRs can expose their contents to repository readers. Keep credentials and confidential objectives out of them.

### Work with pull requests

- **Propose a change.** Choose **Create PR to main** in the workspace. A plain-language objective produces a proposal document. To apply source edits, supply a manifest with the current `main` SHA, target paths, and exact replacements. Confirm the request on GitHub and follow the resulting PR.
- **Inspect findings.** Choose **Self scan → PR** and then **Run workflow** on GitHub. The scan checks the current source and publishes a report PR when material findings change. [Self-scan workflow](.github/workflows/lane-ops-audit.yml)
- **Verify a change.** On a supported PR, the owner can comment `@ultron verify`. Use the reported commit and Actions run to check the result for that revision. [PR commands and recovery](docs/PR-CONVERSATION-BRAIN.md)

## Run locally

The optional Node.js runtime serves a loopback console with read-only commands and locally stored receipts. To get started, use Node.js 20 or newer. The default server starts without a model or a dependency install.

```sh
git clone https://github.com/michaeljwilliams0123/Ultron.MW.git
cd Ultron.MW
node src/server.mjs
```

Open <http://127.0.0.1:4782/> and enter `/help`. The server prints a temporary pairing key for owner-only local actions. Local state and notes are stored in plaintext. Set `ULTRON_PORT` to choose a different port.

For local model responses, enable Ollama with `ULTRON_ENABLE_LOCAL_MODEL=1`, or configure the optional Hugging Face provider with a pinned model revision. The browser workspace also offers opt-in WebGPU inference and an encrypted vault for saved conversations. Keep the vault passphrase if you need to reopen or export that history. [Local models and storage](docs/ARCHITECTURE.md)

## How execution is recorded

- **GitHub** holds the canonical source, task issues, PRs, and CI runs. The owner account is `michaeljwilliams0123`. The dedicated contributor `michaeljwilliams0123ultron` has a separate identity. Each named Codex author needs its own execution evidence. [GitHub identities](docs/CANONICAL-GITHUB-IDENTITY.md) · [Codex authors and routing](docs/CODEX-AUTHORS.md)
- **The hosted backend** records task state, attempts, and events in PostgreSQL. For an interrupted write, inspect the recorded event and the destination before retrying. The migration plan targets Cloudflare for the UI, API, and scheduler, and Neon for PostgreSQL. It retains Hatchable as the writer until an owner-authorized cutover. [Migration tracker](https://github.com/michaeljwilliams0123/Ultron.MW/issues/757) · [Acceptance record](docs/ACCEPTANCE-STATUS.md)
- **Learning and routing** use verified outcomes and owner feedback to evaluate recommendations on held-out cases. Use `/learning status` to see whether enough qualifying evidence exists. Changes to routing have a recorded baseline and rollback path. [Evaluation and promotion criteria](docs/ARCHITECTURE.md#learning-and-release-evidence)

A merged PR identifies the source on `main`. To check what is running, use the deployment record and a receipt from the target runtime. [Architecture decisions](docs/governance/ARCHITECTURE-GOVERNANCE.md) · [Component and retirement register](docs/governance/RETIREMENT-REGISTER.md)

## Develop and verify

CI uses Node.js 24. Install the locked dependencies and run the fast smoke tests from the repository root.

```sh
npm ci --ignore-scripts
npm run verify:fast
```

For the full source regression suite, run `node scripts/verify.mjs`. For changes to GitHub Actions, also run `bash scripts/lint-workflows.sh`. The workflow guide covers hosted checks, manual thorough runs, and recovery. [Workflow guide](docs/WORKFLOW-CHEAT-SHEET.md) · [Contributor instructions](AGENTS.md)

The shared command catalog is in [docs/core/capabilities.mjs](docs/core/capabilities.mjs). The [local runtime](src/), [Council Room and hosted API](cloud/hatchable/), and [Cloudflare Workers](cloudflare/) have separate entry points. For data handling or vulnerability reports, see [the security policy](SECURITY.md). The repository declares no license grant.
