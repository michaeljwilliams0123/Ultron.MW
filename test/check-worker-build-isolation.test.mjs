import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { verifyWorkerBuild, verifyRepository, parseWranglerConfig, ROOT, WATCH_PATHS } from '../scripts/check-worker-build-isolation.mjs';
const good = {
  name: 'ultron-agent-relay-v3-staging',
  main: 'worker-v3.mjs',
  workers_dev: true,
  preview_urls: true,
  d1_databases: [{
    binding: 'RELAY_DB',
    database_name: 'ultron-agent-relay-v3-staging',
    database_id: 'fa7eff0e-1347-484a-885b-a8010a6ad69f',
  }],
};
const args = () => ({
  root: ROOT,
  deployCommand: 'npx wrangler@4 deploy --config wrangler.v3-staging.jsonc',
  watchPaths: [...WATCH_PATHS],
  config: structuredClone(good),
  filesPresent: true,
});

test('canonical staging-only Worker configuration passes', () => {
  assert.deepEqual(verifyWorkerBuild(args()), {
    ok: true,
    script: good.name,
    main: good.main,
    database: 'ultron-agent-relay-v3-staging',
  });
});

test('repository check validates an isolated source fixture without Cloudflare credentials', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'ultron-worker-isolation-'));
  const dir = join(tmp, 'cloudflare', 'agent-relay');
  try {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'wrangler.v3-staging.jsonc'), '// staging only\n' + JSON.stringify(good));
    writeFileSync(join(dir, 'worker-v3.mjs'), 'export default { fetch() {} };\n');
    assert.equal(verifyRepository(tmp).ok, true);
    const scripts = join(tmp, 'scripts');
    mkdirSync(scripts);
    const cliFile = join(scripts, 'check-worker-build-isolation.mjs');
    copyFileSync(new URL('../scripts/check-worker-build-isolation.mjs', import.meta.url), cliFile);
    const run = (overrides = {}) => spawnSync(process.execPath, [cliFile], {
      cwd: dir, encoding: 'utf8', env: { ...process.env, ...overrides },
    });
    const accepted = run();
    assert.equal(accepted.status, 0, accepted.stderr);
    assert.equal(JSON.parse(accepted.stdout).ok, true);
    const rejected = run({ CF_WORKER_DEPLOY_COMMAND: 'npx wrangler deploy' });
    assert.equal(rejected.status, 1);
    assert.match(rejected.stderr, /WORKER_BUILD_ISOLATION_FAILURE/);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

for (const [label, mutate] of [
  ['wrong build root', x => { x.root = '.'; }],
  ['wrong script target', x => { x.config.name = 'ultron-edge-shield'; }],
  ['wrong entrypoint', x => { x.config.main = 'docs/index.html'; }],
  ['wrong build command', x => { x.deployCommand = 'npx wrangler deploy'; }],
  ['extra wildcard watch path', x => { x.watchPaths.push('docs/**'); }],
  ['wrong D1 database', x => { x.config.d1_databases[0].database_name = 'mahoraga-memory-db'; }],
  ['wrong D1 ID', x => { x.config.d1_databases[0].database_id = '00000000-0000-0000-0000-000000000000'; }],
  ['extra database binding', x => { x.config.d1_databases.push(structuredClone(good.d1_databases[0])); }],
  ['missing entrypoint', x => { x.filesPresent = false; }],
  ['static assets enabled', x => { x.config.assets = { directory: '../../docs' }; }],
  ['static site enabled', x => { x.config.site = { bucket: '../../docs' }; }],
  ['workers.dev disabled', x => { x.config.workers_dev = false; }],
]) {
  test('fail closed: ' + label, () => {
    const candidate = args();
    mutate(candidate);
    assert.throws(() => verifyWorkerBuild(candidate), /WORKER_BUILD_ISOLATION_FAILURE/);
  });
}

test('config parser leaves URL values intact while stripping line comments', () => {
  assert.equal(parseWranglerConfig('// comment\n{"url":"https://example.org/a//b"}').url,
    'https://example.org/a//b');
});
