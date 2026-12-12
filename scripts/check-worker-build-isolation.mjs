#!/usr/bin/env node
// Fail closed if a Cloudflare Worker build is configured against the wrong
// source directory, entry point, script name, or staging D1 database.
// This check uses only Node built-ins and consumes no Cloudflare API credits.
import { readFileSync, existsSync } from 'node:fs';
import { resolve, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const EXPECTED = Object.freeze({
  script: 'ultron-agent-relay-v3-staging',
  main: 'worker-v3.mjs',
  databaseBinding: 'RELAY_DB',
  databaseName: 'ultron-agent-relay-v3-staging',
  databaseId: 'fa7eff0e-1347-484a-885b-a8010a6ad69f',
});
export const ROOT = 'cloudflare/agent-relay';
export const CONFIG = 'wrangler.v3-staging.jsonc';
export const WATCH_PATHS = Object.freeze([
  'cloudflare/agent-relay/worker.mjs',
  'cloudflare/agent-relay/worker-v3.mjs',
  'cloudflare/agent-relay/schema-v3.sql',
  'cloudflare/agent-relay/wrangler.v3-staging.jsonc',
]);

function assert(condition, message) {
  if (!condition) throw new Error('WORKER_BUILD_ISOLATION_FAILURE: ' + message);
}

// The current Wrangler config has only leading // comments, not arbitrary
// JSONC. Do not use a regex that can strip // characters from JSON values.
export function parseWranglerConfig(contents) {
  return JSON.parse(contents.split(/\r?\n/).filter(line => !/^\s*\/\//.test(line)).join('\n'));
}

export function verifyWorkerBuild({ root, deployCommand, watchPaths, config, filesPresent }) {
  assert(root === ROOT, 'root must be ' + ROOT);
  assert(deployCommand === 'npx wrangler@4 deploy --config ' + CONFIG, 'unexpected deploy command');
  const expectedWatch = [...WATCH_PATHS].sort();
  assert(Array.isArray(watchPaths) && watchPaths.length === expectedWatch.length &&
    [...watchPaths].sort().every((value, index) => value === expectedWatch[index]),
  'watch paths must be restricted to the four v3 relay files');
  assert(config.name === EXPECTED.script, 'script identity mismatch');
  assert(config.main === EXPECTED.main, 'entrypoint mismatch');
  assert(config.workers_dev === true, 'staging workers.dev must be enabled');
  assert(config.preview_urls === true, 'staging preview URLs must be enabled');
  assert(Array.isArray(config.d1_databases) && config.d1_databases.length === 1,
    'exactly one dedicated staging D1 database is required');
  const [db] = config.d1_databases;
  assert(db.binding === EXPECTED.databaseBinding &&
    db.database_name === EXPECTED.databaseName &&
    db.database_id === EXPECTED.databaseId, 'staging D1 binding mismatch');
  assert(!Object.hasOwn(config, 'assets') && !Object.hasOwn(config, 'site'),
    'static asset deployment configuration is forbidden');
  assert(filesPresent === true, 'Worker entrypoint is missing');
  // Do not require a plaintext secret in source control.
  // Secret restoration requires an authenticated Cloudflare secret-put.
  return { ok: true, script: config.name, main: config.main, database: db.database_name };
}

// Resolve from this script, not the process CWD: Workers Builds runs in cloudflare/agent-relay.
export function verifyRepository(repoRoot = fileURLToPath(new URL('../', import.meta.url))) {
  const dir = resolve(repoRoot, ROOT);
  const configFile = resolve(dir, CONFIG);
  const entryFile = resolve(dir, EXPECTED.main);
  const cliRoot = process.env.CF_WORKER_BUILD_ROOT ?? ROOT;
  const cliDeploy = process.env.CF_WORKER_DEPLOY_COMMAND ??
    ('npx wrangler@4 deploy --config ' + CONFIG);
  const cliWatch = process.env.CF_WORKER_WATCH_PATHS
    ? process.env.CF_WORKER_WATCH_PATHS.split(',').map(x => x.trim())
    : WATCH_PATHS;
  assert(existsSync(configFile), 'Wrangler config absent');
  const config = parseWranglerConfig(readFileSync(configFile, 'utf8'));
  const result = verifyWorkerBuild({
    root: cliRoot, deployCommand: cliDeploy, watchPaths: cliWatch,
    config, filesPresent: existsSync(entryFile),
  });
  // Ensure the entrypoint is contained within the configured build root.
  const rel = relative(dir, entryFile);
  assert(rel !== '..' && !rel.startsWith('..' + sep), 'entrypoint escapes build root');
  return result;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    console.log(JSON.stringify(verifyRepository()));
  } catch (error) {
    console.error(String(error.message));
    process.exitCode = 1;
  }
}
