#!/usr/bin/env node
/**
 * Read-only, zero-credit Cloudflare Worker source & cron parity check.
 * Verifies wrangler.toml invariants and agent-relay module syntax without network calls.
 */
import { readFileSync, existsSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const wranglerPath = join(root, 'cloudflare', 'edge-shield', 'wrangler.toml');
const relayWorkerPath = join(root, 'cloudflare', 'agent-relay', 'worker.mjs');

const errors = [];

if (!existsSync(wranglerPath)) {
  errors.push('Missing cloudflare/edge-shield/wrangler.toml');
} else {
  // Verify runs before npm ci. Use the runner's isolated Python 3.11+ TOML
  // parser so comments, previews and multiline strings cannot stand in for active settings.
  const python = process.platform === 'win32' ? 'py' : 'python3';
  const args = process.platform === 'win32' ? ['-3'] : [];
  try {
    const config = JSON.parse(execFileSync(python, [...args, '-I', '-S', '-c',
      'import json, sys, tomllib; json.dump(tomllib.load(sys.stdin.buffer), sys.stdout, default=str)'], {
      input: readFileSync(wranglerPath), encoding: 'utf8', stdio: 'pipe', timeout: 5000,
    }));
    const { vars = {}, triggers = {} } = config;
    if (config.name !== 'ultron-edge-shield') errors.push('wrangler.toml: expected name = "ultron-edge-shield"');
    const { crons } = triggers;
    if (!Array.isArray(crons) || crons.length !== 2 ||
        !crons.includes('0 */6 * * *') || !crons.includes('17 * * * *')) {
      errors.push('wrangler.toml: expected [triggers] crons for six-hour release proof and hourly :17');
    }
    const bindings = Array.isArray(config.hyperdrive) ? config.hyperdrive : [];
    const writers = bindings.filter(entry => entry.binding === 'NEON_SCHEDULER_WRITER');
    if (writers.length !== 1 || !/^[a-f0-9]{32}$/i.test(writers[0].id) ||
        bindings.some(entry => entry !== writers[0] && entry.id === writers[0].id)) {
      errors.push('wrangler.toml: expected a dedicated NEON_SCHEDULER_WRITER Hyperdrive binding');
    }
    for (const [key, expected] of Object.entries({
      GITHUB_REPO: 'michaeljwilliams0123/Ultron.MW',
      ENVIRONMENT: 'production',
      ULTRON_SCHEDULER_TARGET: 'neon',
    })) {
      if (vars[key] !== expected) errors.push(`wrangler.toml: expected [vars] ${key} = "${expected}"`);
    }
    // Match runNeonHour eligibility. Equality with live Neon is a separate release check.
    for (const [key, floor] of [['NEON_SCHEDULER_EPOCH', 10], ['NEON_SCHEDULER_PROFILE', 0]]) {
      const value = vars[key];
      if (typeof value !== 'string' || !/^[1-9][0-9]*$/.test(value) ||
          !Number.isSafeInteger(Number(value)) || Number(value) <= floor) {
        errors.push(`wrangler.toml: expected [vars] ${key} as a decimal string above ${floor}`);
      }
    }
  } catch {
    errors.push('wrangler.toml: cannot parse configuration (requires Python 3.11+ with tomllib)');
  }
}

if (!existsSync(relayWorkerPath)) {
  errors.push('Missing cloudflare/agent-relay/worker.mjs');
} else {
  try {
    execFileSync(process.execPath, ['--check', relayWorkerPath], { stdio: 'pipe' });
  } catch (err) {
    errors.push(`agent-relay/worker.mjs syntax check failed: ${err.message}`);
  }
}

if (errors.length > 0) {
  for (const e of errors) console.error('Cloudflare parity error:', e);
  process.exit(1);
}

console.log('Cloudflare parity OK: edge-shield wrangler.toml (crons=["0 */6 * * *", "17 * * * *"]) and agent-relay/worker.mjs verified.');
