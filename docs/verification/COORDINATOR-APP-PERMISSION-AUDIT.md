# Coordinator App installation permission audit (#687)

This source inventory describes the Ultron.MW checkout being audited. Record
the checkout SHA with the output. Use the separate owner verification procedure
for the active deployment and installation settings.

## Source inventory

The current checkout contains 16 direct JavaScript requests and four
GitHub Actions token steps. The inventory records the App, source location,
repository target, and explicit permission sets for each recognized site.
For requests controlled by callers, the result names the relevant policy and
records the known Coordinator callers where source identifies them.

- Coordinator requests explicitly cover `actions:write`, `contents:read`,
  `contents:write`, `issues:write`, `metadata:read`, and `pull_requests:write`.
  They include Lane Ops branch refresh and both Council Debate token steps.
- The incumbent runtime's private-repository read broker requests
  `metadata:read`, `contents:read`, `pull_requests:read`, `actions:read`,
  and `checks:read` for repository `1424939667`. It checks the returned
  repository and exact read grants before using the token.
- The live 6-scope verifier (`scripts/verify-coordinator-6scopes.mjs`) requests
  `metadata:read`, `checks:read`, `actions:write`, `contents:write`,
  `issues:write`, and `pull_requests:write` for repository `1424939667`. The
  audit reads that source only; the verifier needs the owner's Coordinator
  credentials and is not run here.
- The Admin sandbox rejects the Coordinator identity. Its administration
  requests and the Admin Operator verifiers belong to the separate Admin
  Operator App. Secondary Admin and Mahoraga also use separate credentials.
- The dedicated Council Gate requests `checks:write`. That request belongs
  to the Gate App installation.
- The Council live review requests `metadata:read`, `issues:read`, and
  `pull_requests:write` to read its exact PR target and publish one COMMENT
  review. Council fleet proof requests `metadata:read`. Other
  users of those issuers depend on their configured identity and operation.
  For example, the operation policy defines `webhooks:write` for
  `webhooks.ping`. That profile alone cannot establish live Coordinator use.

The scan looks for literal installation-token endpoints and GitHub Actions
token steps in source. It flags unresolved scopes outside the reviewed caller
policies. Read the identified policies for dynamic requests. The reported
permissions are source observations. An unobserved permission requires live
consumer and installation verification before any removal.

## #527 branch canary

The canary requests `contents:write` and `metadata:read` for repository
`1424939667`. It separately requests `contents:read` and `metadata:read` for
readback. The installation proof requests `metadata:read` alone. The audit
tests capture the canary requests through the existing transport seam, and
the canary and installation-proof suites cover the scoped responses, denial
paths, and reconciliation.

## Verification

From the repository root with the locked development dependencies installed:

    git rev-parse HEAD
    node scripts/audit-coordinator-app-permissions.mjs
    node --test test/coordinator-app-permissions-audit.test.mjs \
      test/hatchable-github-branch-canary.test.mjs \
      test/github-app-installation-proof.test.mjs

## Owner verification and rollback

Before a permission change, confirm deployment and workflow usage on the
shared Coordinator installation and record owner-reviewed exceptions for
broad grants still needed. Keep #687 open until authorized live verification
covers the affected Council, workflow, issue, release, and branch operations.

If an approved removal breaks an operation, restore that permission in the
shared Coordinator App's **Permissions & events** settings. Verify the same
App, installation, and repository using the Coordinator installation proof.
Then verify the affected operation under its existing owner approval, stop,
and receipt controls. Use a fresh authorization for any required write
canary. The completed #527 grant has already been consumed.
