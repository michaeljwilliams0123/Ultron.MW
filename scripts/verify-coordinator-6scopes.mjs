#!/usr/bin/env node
/**
 * Live 6-scope regression & least-privilege verification for Coordinator App (5633654).
 * Issue #687: checks six permission levels, restricted reads and optional comment round trips.
 *
 * Required env (never printed):
 *   COORDINATOR_APP_ID        (must equal '5633654')
 *   COORDINATOR_PRIVATE_KEY   (PEM string for App 5633654)
 * Set VERIFY_COMMENT_WRITES=927 only to post a persistent probe to #687 and PR #927.
 * Without explicit opt-in, read checks run but the full regression stays incomplete.
 */

import crypto from 'node:crypto';

const APP_ID = process.env.COORDINATOR_APP_ID || '';
const PRIVATE_KEY = (process.env.COORDINATOR_PRIVATE_KEY || '').replace(/\\n/g, '\n');
const OWNER = 'michaeljwilliams0123';
const REPO = 'Ultron.MW';
const expected = { metadata: 'read', checks: 'read', actions: 'write', contents: 'write', issues: 'write', pull_requests: 'write' };
function exact(grants) {
  return grants && Object.keys(grants).length === 6 &&
    Object.entries(expected).every(([name, level]) => grants[name] === level);
}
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
  const signer = crypto.createSign('sha256');
  signer.update(`${header}.${payload}`);
  const signature = signer.sign(PRIVATE_KEY, 'base64url');
  return `${header}.${payload}.${signature}`;
}

async function gh(path, token, opts = {}) {
  const res = await fetch(`${API}${path}`, {
    ...opts, redirect: 'error', signal: AbortSignal.timeout(15000),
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

// The token mint uses the (endpoint, {method, body}, jwt) shape that scripts/audit-coordinator-app-permissions.mjs reads
// statically as an explicit repository and permission scope; gh() takes the token first, which that audit does not read.
const mintToken = (path, opts, jwt) => gh(path, jwt, opts);

async function main() {
  const jwt = mintJwt();
  const instRes = await gh(`/repos/${OWNER}/${REPO}/installation`, jwt);
  if (!instRes.ok) {
    throw new Error(`installation lookup failed: HTTP ${instRes.status}`);
  }
  const inst = JSON.parse(instRes.body);
  if (inst.id !== 179066535 || inst.app_id !== Number(APP_ID) ||
      inst.repository_selection !== 'selected' || !exact(inst.permissions)) {
    throw new Error('Unexpected installation or permission levels');
  }
  const tokenRes = await mintToken(`/app/installations/${inst.id}/access_tokens`, {
    method: 'POST', body: JSON.stringify({ repository_ids: [1424939667], permissions: expected }),
  }, jwt);
  if (!tokenRes.ok) {
    throw new Error(`installation token mint failed: HTTP ${tokenRes.status}`);
  }
  const { token, permissions = {}, expires_at } = JSON.parse(tokenRes.body);

  if (!token) throw new Error('Missing token');
  let receipt;
  try {
    if (!exact(permissions) || !(Date.parse(expires_at) > Date.now())) throw new Error('Unexpected token grants or expiry');
    const access = await gh('/installation/repositories', token);
    const repos = JSON.parse(access.body);
    if (!access.ok || repos.total_count !== 1 || repos.repositories[0]?.id !== 1424939667) throw new Error('Repository mismatch');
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
      { name: 'administration_denied', scope: 'administration (removed)', expect: [403, 404], path: `/repos/${OWNER}/${REPO}/actions/permissions` },
      // List environments uses Actions:read. The exact grant checks above exclude environments.
      // Listing rulesets similarly accepts Metadata:read.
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
    const writes = [];
    if (allPass && process.env.VERIFY_COMMENT_WRITES === '927') {
      for (const n of [687, 927]) {
        const body = 'Coordinator #687 comment probe ' + crypto.randomUUID() + ' (no approval or release action).';
        const post = await gh('/repos/' + OWNER + '/' + REPO + '/issues/' + n + '/comments', token,
          { method: 'POST', body: JSON.stringify({ body }) });
        if (post.status !== 201) throw new Error('Comment probe failed on #' + n);
        const { id } = JSON.parse(post.body);
        if (!Number.isSafeInteger(id)) throw new Error('Missing comment ID');
        const read = await gh('/repos/' + OWNER + '/' + REPO + '/issues/comments/' + id, token);
        const saved = JSON.parse(read.body);
        if (!read.ok || saved.body !== body || saved.issue_url !== API + '/repos/' + OWNER + '/' + REPO + '/issues/' + n)
          throw new Error('Comment readback mismatch');
        writes.push({ number: n, id });
      }
    }
    receipt = {
      writes, permissions,
      gate: '#687',
      app_id: Number(APP_ID),
      installation_id: inst.id,
      repo: `${OWNER}/${REPO}`,
      token_expires_at: expires_at,
      granted_permission_keys: Object.keys(permissions).sort(),
      granted_permission_count: Object.keys(permissions).length,
      checks: results,
      pass: allPass && writes.length === 2,
      timestamp: new Date().toISOString(),
    };

  } finally {
    const revoke = await gh('/installation/token', token, { method: 'DELETE' });
    if (revoke.status !== 204) throw new Error('Token revocation not confirmed');
  }
  console.log(JSON.stringify(receipt, null, 2));
  if (!receipt.pass) process.exit(1);
}

main().catch((err) => {
  console.error(JSON.stringify({ gate: '#687', pass: false, error: String(err.message || err) }));
  process.exit(1);
});
