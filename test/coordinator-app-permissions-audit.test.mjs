import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { auditCoordinatorAppPermissions } from '../scripts/audit-coordinator-app-permissions.mjs';
import { APP, REPO, canary } from './helpers/github-branch-canary-fixture.mjs';

test('inventories direct requests and workflow steps individually', () => {
  const report = auditCoordinatorAppPermissions();
  assert.equal(report.ok, true, JSON.stringify(report.findings));
  assert.equal(report.inventoriedCount, 20);
  const readBroker=report.inventory.find(({file})=>file==='cloud/hatchable/lib/github-app-read-broker.js');
  assert.equal(readBroker.app,'Coordinator');
  assert.deepEqual(readBroker.repositoryScope,{kind:'repository_ids',values:[1424939667]});
  assert.deepEqual(readBroker.permissionSets,[{
    metadata:'read',contents:'read',pull_requests:'read',actions:'read',checks:'read'
  }]);
  const sixScopes=report.inventory.find(({file})=>file==='scripts/verify-coordinator-6scopes.mjs');
  assert.equal(sixScopes.app,'Coordinator');
  assert.deepEqual(sixScopes.repositoryScope,{kind:'repository_ids',values:[1424939667]});
  assert.deepEqual(sixScopes.permissionSets,[{
    metadata:'read',checks:'read',actions:'write',contents:'write',issues:'write',pull_requests:'write'
  }]);
  const steps = report.inventory.filter(({ file, app }) => file.startsWith('.github/') && app === 'Coordinator');
  assert.deepEqual(steps.map(({ site, repositoryScope, permissionSets }) => ({ site, repositoryScope, permissionSets })), [
    {
      site: 'app',
      repositoryScope: { kind: 'repositories', values: ['Ultron.MW'] },
      permissionSets: [{ contents: 'read', issues: 'write' }],
    },
    {
      site: 'coordinator',
      repositoryScope: { kind: 'current-repository', values: [REPO] },
      permissionSets: [{ metadata: 'read' }],
    },
    {
      site: 'coordinator',
      repositoryScope: { kind: 'repositories', values: ['Ultron.MW'] },
      permissionSets: [{ contents: 'write', pull_requests: 'write' }],
    },
  ]);
  assert.equal(report.inventory.filter(({ file }) => file === 'scripts/verify-admin-operator.mjs').length, 2);
});

test('records known Coordinator callers under shared token issuers', () => {
  const { inventory } = auditCoordinatorAppPermissions();
  const council = inventory.find(({ file }) => file === 'src/council-members.mjs');
  const fleet = inventory.find(({ file }) => file === 'src/security/crypto_auth.mjs');
  assert.deepEqual(council.reviewedCallers, [{
    app: 'Coordinator',
    file: 'scripts/council-live-review.mjs',
    workflow: '.github/workflows/council-required-status.yml',
    permissions: { metadata: 'read', issues: 'read', pull_requests: 'write' },
  }]);
  assert.deepEqual(fleet.reviewedCallers, [{
    app: 'Coordinator',
    file: 'scripts/verify-council-fleet.mjs',
    workflow: '.github/workflows/council-debate.yml',
    operation: 'identity.read',
    permissions: { metadata: 'read' },
  }]);
});

test('reports permissions by App and leaves removal subject to live verification', () => {
  const report = auditCoordinatorAppPermissions();
  const sandbox = report.inventory?.find(({ file }) => file === 'src/admin-sandbox-runtime.mjs');
  assert.equal(sandbox?.app, 'Admin Operator');
  assert.deepEqual(sandbox.permissionSets, [{ administration: 'write' }]);
  const gate = report.inventory.find(({ file }) => file === '.github/workflows/council-required-status.yml');
  assert.equal(gate.app, 'Council Gate');
  assert.ok(report.coordinatorPermissions.includes('actions:write'));
  assert.ok(!report.coordinatorPermissions.includes('checks:write'));
  assert.ok(!report.coordinatorPermissions.includes('administration:write'));
  assert.equal(report.liveVerificationRequired, true);
  assert.ok(!Object.hasOwn(report, 'unusedAppPermissions'));
});

test('matches the two #527 request bodies emitted by the canary transport', async () => {
  const now = Date.parse('2026-12-08T17:00:00Z');
  const requests = [];
  let responsePermissions;
  const identity = canary.createBranchIdentity({
    appCredentials: APP,
    clock: () => now,
    fetchImpl: async (_url, { body }) => {
      const request = JSON.parse(body);
      requests.push(request);
      return Response.json({
        token: 'fixture-token',
        permissions: responsePermissions ?? request.permissions,
        repositories: [{ id: 1424939667, full_name: REPO }],
        expires_at: new Date(now + 1000).toISOString(),
      }, { status: 201 });
    },
  });
  await identity.getTokenForScope('repair.branch.create');
  await identity.getReadToken();

  assert.deepEqual(requests, [
    { repository_ids: [1424939667], permissions: { contents: 'write', metadata: 'read' } },
    { repository_ids: [1424939667], permissions: { contents: 'read', metadata: 'read' } },
  ]);
  const site = auditCoordinatorAppPermissions().inventory?.find(
    ({ file }) => file === 'cloud/hatchable/lib/github-branch-canary.js',
  );
  assert.deepEqual(site?.repositoryScope, { kind: 'repository_ids', values: requests[0].repository_ids });
  assert.deepEqual(site.permissionSets, requests.map(({ permissions }) => permissions));
  responsePermissions = { contents: 'write', metadata: 'read', issues: 'write' };
  await assert.rejects(identity.getTokenForScope('repair.branch.create'), /token-response-invalid/);
});

function auditFixture(t, file, source) {
  const root = mkdtempSync(join(tmpdir(), 'coordinator-audit-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(dirname(join(root, file)), { recursive: true });
  writeFileSync(join(root, file), source);
  return auditCoordinatorAppPermissions(root);
}

test('treats a resolved empty map as missing permissions at a reviewed site', (t) => {
  const file = 'src/council-members.mjs';
  const report = auditFixture(t, file, [
    'const requested = {};',
    "fixture('/access_tokens', { method: 'POST', body: JSON.stringify({ repositories: ['Ultron.MW'], permissions: requested }) });",
  ].join('\n'));
  assert.ok(report.findings.some(
    ({ file: candidate, reason }) => candidate === file && reason === 'missing-permissions-scope',
  ));
});

test('flags a workflow token targeted outside the reviewed repository owner', (t) => {
  const file = '.github/workflows/example.yml';
  const expression = (context, name) => '$' + '{{ ' + context + '.' + name + ' }}';
  const report = auditFixture(t, file, [
    'jobs:',
    '  example:',
    '    steps:',
    '      - uses: actions/create-github-app-token@64ab729a6294000f5aa4a4bc0b73d1f32bc45510',
    '        with:',
    '          client-id: ' + expression('vars', 'ULTRON_BUILDER_CLIENT_ID'),
    '          private-key: ' + expression('secrets', 'ULTRON_COORDINATOR_PRIVATE_KEY'),
    '          owner: example-org',
    '          repositories: Ultron.MW',
    '          permission-metadata: read',
  ].join('\n'));
  assert.ok(report.findings.some(
    ({ file: candidate, reason }) => candidate === file && reason === 'missing-repository-scope',
  ));
});

// The 6-scope verifier's gh(path, token, options) helper put the token before its options, a shape requestPayload()
// does not read. Its mint now uses (endpoint, {method, body}, jwt); a request the audit cannot resolve statically,
// or that is not a POST, must stay a finding rather than be assumed scoped.
test('flags a reviewed mint unless a POST body statically names its repository and permissions', (t) => {
  const file = 'scripts/verify-coordinator-6scopes.mjs';
  const endpoint = '`/app/installations/${id}/access_tokens`';
  const scoped = 'repository_ids: [1424939667], permissions: expected';
  const request = (body, method = 'POST') => `{ method: '${method}', body: JSON.stringify({ ${body} }) }`;
  const audit = (call) => auditFixture(t, file, [
    "const expected = { metadata: 'read', contents: 'write' };",
    'async function main(id, jwt) {',
    '  await ' + call + ';',
    '}',
  ].join('\n'));
  const reasons = (report) => report.findings.filter((item) => item.file === file).map(({ reason }) => reason).sort();

  const resolved = audit(`mintToken(${endpoint}, ${request(scoped)}, jwt)`);
  assert.deepEqual(reasons(resolved), []);
  const site = resolved.inventory.find((item) => item.file === file);
  assert.deepEqual(site.repositoryScope, { kind: 'repository_ids', values: [1424939667] });
  assert.deepEqual(site.permissionSets, [{ metadata: 'read', contents: 'write' }]);

  assert.deepEqual(reasons(audit(`mintToken(${endpoint}, ${request('permissions: expected')}, jwt)`)), ['missing-repository-scope']);
  assert.deepEqual(reasons(audit(`mintToken(${endpoint}, ${request('repository_ids: [1424939667]')}, jwt)`)), ['missing-permissions-scope']);
  const unreadable = ['missing-permissions-scope', 'missing-repository-scope'];
  assert.deepEqual(reasons(audit(`gh(${endpoint}, jwt, ${request(scoped)})`)), unreadable);
  assert.deepEqual(reasons(audit(`mintToken(${endpoint}, ${request(scoped, 'GET')}, jwt)`)), unreadable);

  // The allowlist entry stays narrow: exactly one mint site, and no permissions binding that could vouch for a body
  // the audit cannot resolve.
  const mint = `mintToken(${endpoint}, ${request(scoped)}, jwt)`;
  assert.deepEqual(reasons(audit(`${mint}; await ${mint}`)), ['unexpected-mint-site-count']);
  const unresolved = auditFixture(t, file, [
    "const expected = JSON.parse('{}');",
    'async function main(id, jwt) {',
    '  await ' + mint + ';',
    '}',
  ].join('\n'));
  assert.deepEqual(reasons(unresolved), ['missing-permissions-scope']);
});
