import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { auditWorkflowReferences } from '../scripts/check-workflow-references.mjs';
import { scanWorkflow } from '../src/workflow-consolidation.mjs';

const rootUrl = new URL('../', import.meta.url);
const rootDir = fileURLToPath(rootUrl);
const workflowsDir = join(rootDir, '.github', 'workflows');
const workflowFiles = readdirSync(workflowsDir).filter(f => /\.ya?ml$/.test(f)).sort();
const readWorkflow = name => readFileSync(join(workflowsDir, name), 'utf8');

test('check-cloudflare-parity.mjs passes on repo root and fails closed on drift', () => {
  const ok = spawnSync(process.execPath, [join(rootDir, 'scripts', 'check-cloudflare-parity.mjs')], {
    cwd: rootDir,
    encoding: 'utf8',
  });
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /Cloudflare parity OK/);

  const tempRoot = mkdtempSync(join(tmpdir(), 'ultron-cf-parity-'));
  try {
    mkdirSync(join(tempRoot, 'scripts'), { recursive: true });
    cpSync(join(rootDir, 'scripts', 'check-cloudflare-parity.mjs'), join(tempRoot, 'scripts', 'check-cloudflare-parity.mjs'));
    for (const [dir, file] of [['edge-shield', 'wrangler.toml'], ['agent-relay', 'worker.mjs']]) {
      mkdirSync(join(tempRoot, 'cloudflare', dir), { recursive: true });
      cpSync(join(rootDir, 'cloudflare', dir, file), join(tempRoot, 'cloudflare', dir, file));
    }

    // 1. Tamper cron in wrangler.toml -> must fail closed
    const wranglerPath = join(tempRoot, 'cloudflare', 'edge-shield', 'wrangler.toml');
    const originalToml = readFileSync(wranglerPath, 'utf8');
    writeFileSync(wranglerPath, originalToml.replace('0 */6 * * *', '0 */12 * * *'));
    const badCron = spawnSync(process.execPath, [join(tempRoot, 'scripts', 'check-cloudflare-parity.mjs')], {
      cwd: tempRoot,
      encoding: 'utf8',
    });
    assert.notEqual(badCron.status, 0);
    assert.match(badCron.stderr, /crons/);

    // Reproduce the missing production bindings and schedule from #757 / #867.
    for (const [field, changed] of [
      ['crons', originalToml.replace(', "17 * * * *"', '')],
      ['crons', originalToml.replace('crons =', '# crons =')],
      ['crons', originalToml.replace('[triggers]', '[previews.triggers]')],
      ['NEON_SCHEDULER_EPOCH', originalToml.replace(/^NEON_SCHEDULER_EPOCH.*$/m, '')],
      ['NEON_SCHEDULER_EPOCH', originalToml.replace(/^NEON_SCHEDULER_EPOCH.*$/m, 'NEON_SCHEDULER_EPOCH = "10"')],
      ['NEON_SCHEDULER_PROFILE', originalToml.replace(/^NEON_SCHEDULER_PROFILE.*$/m, 'NEON_SCHEDULER_PROFILE = 16')],
      ['ULTRON_SCHEDULER_TARGET', originalToml.replace(/^ULTRON_SCHEDULER_TARGET.*$/m, 'ULTRON_SCHEDULER_TARGET = "standby"')],
      ['GITHUB_REPO', originalToml.replace('GITHUB_REPO', '# GITHUB_REPO')],
      ['NEON_SCHEDULER_WRITER', originalToml.replace('NEON_SCHEDULER_WRITER', 'DISABLED_WRITER')],
      ['NEON_SCHEDULER_WRITER', originalToml.replace(/(binding = "NEON_SCHEDULER_WRITER"\s*id = )"[^"]+"/, '$1""')],
    ]) {
      assert.notEqual(changed, originalToml, `missing test fixture for ${field}`);
      writeFileSync(wranglerPath, changed);
      const result = spawnSync(process.execPath, [join(tempRoot, 'scripts', 'check-cloudflare-parity.mjs')], {
        cwd: tempRoot, encoding: 'utf8',
      });
      assert.equal(result.status, 1, `accepted drift in ${field}: ${result.stdout}`);
      assert.match(result.stderr, new RegExp(field));
      assert.doesNotMatch(result.stdout, /parity OK/);
    }

    // 2. Restore wrangler.toml and break worker.mjs syntax -> must fail closed
    writeFileSync(wranglerPath, originalToml);
    const workerPath = join(tempRoot, 'cloudflare', 'agent-relay', 'worker.mjs');
    writeFileSync(workerPath, 'export default { async fetch( { }\n');
    const badSyntax = spawnSync(process.execPath, [join(tempRoot, 'scripts', 'check-cloudflare-parity.mjs')], {
      cwd: tempRoot,
      encoding: 'utf8',
    });
    assert.notEqual(badSyntax.status, 0);
    assert.match(badSyntax.stderr, /syntax check failed/);
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('check-workflow-references.mjs verifies all 14 workflows with zero errors', () => {
  const result = auditWorkflowReferences(rootUrl);
  assert.deepEqual(result.errors, []);
  assert.equal(result.workflowCount, 14);
  assert.ok(result.referencesChecked >= 100, `expected >= 100 references, got ${result.referencesChecked}`);
});

test('every workflow has top-level permissions, concurrency, per-job timeout-minutes, and staggered crons', () => {
  const crons = [];
  for (const file of workflowFiles) {
    const yml = readWorkflow(file);
    assert.match(yml, /^permissions:\n  contents: read\n/m, `${file} missing read-only default permissions`);
    assert.match(yml, /^\s*concurrency:\s*$/m, `${file} missing concurrency block`);

    const jobs = scanWorkflow(yml).jobs;
    assert.ok(jobs.length > 0, `${file} must declare at least one job`);
    for (let i = 0; i < jobs.length; i++) {
      const job = jobs[i];
      const start = yml.indexOf(`\n  ${job}:\n`);
      const end = i + 1 < jobs.length ? yml.indexOf(`\n  ${jobs[i + 1]}:\n`, start + 1) : yml.length;
      const body = yml.slice(start, end > start ? end : yml.length);
      if (!/^\s+uses:\s+\./m.test(body)) {
        assert.match(body, /^\s+timeout-minutes:\s+\d+/m, `${file}#${job} missing timeout-minutes`);
      }
    }

    for (const m of yml.matchAll(/^\s*-\s*cron:\s*['"]([^'"]+)['"]/gm)) {
      crons.push({ file, cron: m[1] });
    }
  }

  const cronStrings = crons.map(c => c.cron);
  assert.equal(new Set(cronStrings).size, cronStrings.length, `duplicate crons found: ${JSON.stringify(crons)}`);
  assert.deepEqual(crons,[{file:'ultron-core.yml',cron:'23 */6 * * *'}]);
});

test('contract checks moved into Verify and the stale queue report is owner-only', () => {
  const contract = readWorkflow('verify.yml');
  assert.ok(contract.includes('node --test test/neon-hourly-scheduler.test.mjs test/workflow-gems-and-cloudflare-parity.test.mjs'));
  for (const script of ['check-workflow-references','check-cloudflare-parity','audit-secret-isolation'])
    assert.ok(contract.includes('node scripts/'+script+'.mjs'));
  assert.match(contract, /git config --global safe\.bareRepository explicit/);
  assert.match(contract, /persist-credentials:\s*false/);
  const ops = readWorkflow('lane-ops-audit.yml');
  const reaper = ops.split('\n  reap-stale-queued-runs:\n')[1].split('\n  sequenced-pr-refresh:')[0];
  assert.doesNotMatch(ops,/schedule:|cron:/);
  assert.match(reaper, /inputs\.ops_task == 'reap-stale-queued-runs'/);
  assert.match(reaper, /github\.actor_id == '308995719'/);
  assert.match(reaper, /actions:\s*read/);
  assert.doesNotMatch(reaper, /deleteWorkflowRun|actions:\s*write/);
});
