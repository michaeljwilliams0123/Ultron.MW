// Deterministic Coordinator App installation permission & mint-path audit (#687).
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const REVIEWED_MINT_CONSUMERS = Object.freeze({
  'cloud/hatchable/lib/chat-executor.js': Object.freeze({
    repoScope: 'repository_ids',
    permissions: ['pull_requests:write', 'contents:write', 'metadata:read'],
    purpose: 'Protected PR inspection and merge execution',
  }),
  'cloud/hatchable/lib/council-deep-dispatch.js': Object.freeze({
    repoScope: 'repository_ids',
    permissions: ['actions:write', 'contents:read'],
    purpose: 'Dispatch council-debate workflow',
  }),
  'cloud/hatchable/lib/github-app-installation-proof.js': Object.freeze({
    repoScope: 'repository_ids',
    permissions: ['metadata:read'],
    purpose: 'Down-scoped installation proof readback',
  }),
  'cloud/hatchable/lib/github-branch-canary.js': Object.freeze({
    repoScope: 'repository_ids',
    permissions: ['contents:write', 'metadata:read'],
    purpose: '#527 branch-canary write & rollback',
  }),
  'cloud/hatchable/lib/github-pr-comment-canary.js': Object.freeze({
    repoScope: 'repository_ids',
    permissions: ['issues:write', 'pull_requests:write', 'metadata:read'],
    purpose: 'PR comment canary write',
  }),
  'cloud/hatchable/lib/mahoraga-actions.js': Object.freeze({
    repoScope: 'repository_ids',
    permissions: ['caller-scoped'],
    purpose: 'Mahoraga workflow/action dispatch with exact permission readback',
  }),
  'scripts/verify-admin-operator.mjs': Object.freeze({
    repoScope: 'repository_ids_or_repositories',
    permissions: ['contents:read', 'administration:read', 'administration:write'],
    purpose: 'Admin sandbox operator verification',
  }),
  'scripts/verify-secondary-admin.mjs': Object.freeze({
    repoScope: 'repositories',
    permissions: ['contents:read'],
    purpose: 'Secondary repo read-only verification',
  }),
  'src/admin-sandbox-runtime.mjs': Object.freeze({
    repoScope: 'repository_ids',
    permissions: ['administration:write'],
    purpose: 'Admin sandbox runtime settings mutation',
  }),
  'src/computer/github-app-operator.mjs': Object.freeze({
    repoScope: 'repository_ids',
    permissions: ['caller-scoped'],
    purpose: 'Scoped GitHub App operator transport',
  }),
  'src/council-members.mjs': Object.freeze({
    repoScope: 'repositories',
    permissions: ['metadata', 'issues', 'pull_requests', 'contents', 'checks:read'],
    purpose: 'Council member token exchange (ALLOWED_MINT_SCOPES)',
  }),
  'src/identity/github-app-installation-proof.mjs': Object.freeze({
    repoScope: 'repository_ids',
    permissions: ['metadata:read'],
    purpose: 'Down-scoped installation proof readback',
  }),
  'src/security/crypto_auth.mjs': Object.freeze({
    repoScope: 'repository_ids',
    permissions: ['caller-scoped'],
    purpose: 'Pinned single-repo App token exchange',
  }),
});

export const REQUIRED_BROAD_EXCEPTIONS = Object.freeze([
  'administration:write',
  'actions:write',
  'contents:write',
  'issues:write',
  'pull_requests:write',
  'checks:read',
]);

export const UNUSED_APP_PERMISSIONS = Object.freeze([
  'checks:write',
  'workflows:write',
  'secrets:write',
  'variables:write',
  'webhooks:write',
]);

function walkSourceFiles(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === '.wrangler') continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      walkSourceFiles(full, out);
    } else if (/\.(?:mjs|js)$/.test(entry.name) && !/\.test\.(?:mjs|js)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

export function validateMintCallBlock(snippet) {
  const hasRepoScope = /\brepository_ids\b|\brepositories\b/.test(snippet);
  const hasPermissions = /\bpermissions\b/.test(snippet);
  const issues = [];
  if (!hasRepoScope) issues.push('missing-repository-scope');
  if (!hasPermissions) issues.push('missing-permissions-scope');
  return { ok: issues.length === 0, issues };
}

export function auditCoordinatorAppPermissions(repoRoot = resolve(fileURLToPath(import.meta.url), '../..')) {
  const scanDirs = ['cloud', 'scripts', 'src']
    .map((d) => join(repoRoot, d))
    .filter((d) => {
      try { return readdirSync(d).length >= 0; } catch { return false; }
    });
  const findings = [];
  const observedPaths = new Set();

  for (const dir of scanDirs) {
    for (const file of walkSourceFiles(dir)) {
      const rel = relative(repoRoot, file).replace(/\\/g, '/');
      if (rel === 'scripts/audit-coordinator-app-permissions.mjs') continue;
      const content = readFileSync(file, 'utf8');
      let idx = content.indexOf('/access_tokens');
      while (idx !== -1) {
        observedPaths.add(rel);
        const snippet = content.slice(idx, idx + 450);
        const check = validateMintCallBlock(snippet);
        if (!check.ok) {
          findings.push({ file: rel, reason: check.issues.join(',') });
        }
        if (!Object.hasOwn(REVIEWED_MINT_CONSUMERS, rel)) {
          findings.push({ file: rel, reason: 'uninventoried-mint-site' });
        }
        idx = content.indexOf('/access_tokens', idx + 14);
      }
    }
  }

  for (const expected of Object.keys(REVIEWED_MINT_CONSUMERS)) {
    if (!observedPaths.has(expected)) {
      findings.push({ file: expected, reason: 'missing-expected-mint-site' });
    }
  }

  return {
    ok: findings.length === 0,
    inventoriedCount: observedPaths.size,
    requiredBroadExceptions: REQUIRED_BROAD_EXCEPTIONS,
    unusedAppPermissions: UNUSED_APP_PERMISSIONS,
    findings,
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const report = auditCoordinatorAppPermissions();
  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) process.exit(1);
}
