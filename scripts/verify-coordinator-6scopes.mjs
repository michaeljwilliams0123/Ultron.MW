#!/usr/bin/env node
/**
 * Live 6-scope regression & least-privilege verification for Coordinator App (5633654).
 * Issue #687: verifies that the 6 retained permissions work and removed grants return 403.
 *
 * Required env (never printed):
 *   COORDINATOR_APP_ID        (must equal '5633654')
 *   COORDINATOR_PRIVATE_KEY   (PEM string for App 5633654)
 * Optional env:
 *   GITHUB_OWNER              (default: 'michaeljwilliams0123')
 *   GITHUB_REPO               (default: 'Ultron.MW')
 */

import crypto from 'node:crypto';

const APP_ID = process.env.COORDINATOR_APP_ID || '';
const PRIVATE_KEY = (process.env.COORDINATOR_PRIVATE_KEY || '').replace(/\\n/g, '\n');
const OWNER = process.env.GITHUB_OWNER || 'michaeljwilliams0123';
const REPO = process.env.GITHUB_REPO || 'Ultron.MW';
const API = 'https://api.github.com';

if (APP_ID !== '5633654' || !PRIVATE_KEY.includes('PRIVATE KEY')) {
  console.error(JSON.stringify({
    status: 'skipped',
    reason: 'COORDINATOR_APP_ID=5633654 and COORDINATOR_PRIVATE_KEY required',
    timestamp: new Date().toISOString(),
  }, null, 2));
  process.exit(2);
}

function base64url(input) {
  return Buffer.from(input).toString('base64url');
}

function mintJwt() {
  const now = Math.floor(Date.now() / 1000);
  const header = base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const payload = base64url(JSON.stringify({ iat: now - 60, exp: now + 540, iss: APP_ID }));
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(`${header}.${payload}`);
  const signature = signer.sign(PRIVATE_KEY, 'base64url');
  return `${header}.${payload}.${signature}`;
}

async function gh(path, token, opts = {}) {
  const res = await fetch(`${API}${path}`, {
    ...opts,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'ultron-687-verifier',
      ...(opts.headers || {}),
    },
  });
  return { status: res.status, ok: res.ok, body: await res.text() };
}

async function main() {
  const jwt = mintJwt();
  const instRes = await gh(`/repos/${OWNER}/${REPO}/installation`, jwt);
  if (!instRes.ok) {
    throw new Error(`installation lookup failed: HTTP ${instRes.status}`);
  }
  const inst = JSON.parse(instRes.body);
  const tokenRes = await gh(`/app/installations/${inst.id}/access_tokens`, jwt, { method: 'POST' });
  if (!tokenRes.ok) {
    throw new Error(`installation token mint failed: HTTP ${tokenRes.status}`);
  }
  const { token, permissions = {}, expires_at } = JSON.parse(tokenRes.body);

  const checks = [
    // Positive checks for the 6 retained scopes
    { name: 'metadata_read', scope: 'metadata', expect: [200], path: `/repos/${OWNER}/${REPO}` },
    { name: 'contents_read', scope: 'contents', expect: [200], path: `/repos/${OWNER}/${REPO}/git/ref/heads/main` },
    { name: 'checks_read', scope: 'checks', expect: [200], path: `/repos/${OWNER}/${REPO}/commits/main/check-runs?per_page=1` },
    { name: 'actions_read', scope: 'actions', expect: [200], path: `/repos/${OWNER}/${REPO}/actions/runs?per_page=1` },
    { name: 'issues_read', scope: 'issues', expect: [200], path: `/repos/${OWNER}/${REPO}/issues?state=open&per_page=1` },
    { name: 'pulls_read', scope: 'pull_requests', expect: [200], path: `/repos/${OWNER}/${REPO}/pulls?state=all&per_page=1` },
    // Negative assertions proving removed grants fail closed
    { name: 'secrets_denied', scope: 'secrets (removed)', expect: [403, 404], path: `/repos/${OWNER}/${REPO}/actions/secrets` },
    { name: 'admin_rulesets_denied', scope: 'administration (removed)', expect: [403, 404], path: `/repos/${OWNER}/${REPO}/rulesets` },
    { name: 'environments_denied', scope: 'environments (removed)', expect: [403, 404], path: `/repos/${OWNER}/${REPO}/environments` },
  ];

  const results = [];
  for (const c of checks) {
    const r = await gh(c.path, token);
    results.push({
      name: c.name,
      scope: c.scope,
      http_status: r.status,
      expected: c.expect,
      pass: c.expect.includes(r.status),
    });
  }

  const allPass = results.every((r) => r.pass);
  const receipt = {
    gate: '#687',
    app_id: Number(APP_ID),
    installation_id: inst.id,
    repo: `${OWNER}/${REPO}`,
    token_expires_at: expires_at,
    granted_permission_keys: Object.keys(permissions).sort(),
    granted_permission_count: Object.keys(permissions).length,
    checks: results,
    pass: allPass && Object.keys(permissions).length === 6,
    timestamp: new Date().toISOString(),
  };

  console.log(JSON.stringify(receipt, null, 2));
  if (!receipt.pass) process.exit(1);
}

main().catch((err) => {
  console.error(JSON.stringify({ gate: '#687', pass: false, error: String(err.message || err) }));
  process.exit(1);
});
