import { readdir } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifyGitHubs } from '../src/git-hubs.mjs';
import { parseVerifyShard, selectVerifyShard } from './verify-sharding.mjs';

// Explicit arguments alone select a shard; an ordinary Verify invocation
// must run the full inventory even if its environment contains shard settings.
const args = process.argv.slice(2);
if (args.length !== 0 &&
    !(args.length === 1 && /^--shard=[12]\/2$/.test(args[0]))) {
  throw new Error('Expected no arguments, --shard=1/2 or --shard=2/2');
}
const shard = parseVerifyShard(args);
const root = fileURLToPath(new URL('../', import.meta.url));

async function sourceFiles(directory) {
  const pending = [directory];
  const files = [];
  while (pending.length) {
    const current = pending.pop();
    const entries = await readdir(resolve(root, current), { withFileTypes: true });
    for (const entry of entries) {
      const path = current + '/' + entry.name;
      if (entry.isDirectory()) pending.push(path);
      else if (/\.(mjs|js)$/.test(entry.name)) files.push(path);
    }
  }
  return files.sort();
}

function run(args) {
  const result = spawnSync(process.execPath, args, { cwd: root, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status || 1);
}

const t0 = Date.now();
for (const directory of ['src', 'docs', 'scripts', 'test']) {
  for (const path of await sourceFiles(directory)) run(['--check', path]);
}
const checkMs = Date.now() - t0;

const t1 = Date.now();
const hubs = await verifyGitHubs(root);
console.log('Git-backed hubs verified:', hubs.accepted, hubs.indexSha256);
const hubsMs = Date.now() - t1;

const tests = [];
for (const path of await sourceFiles('test')) {
  if (path.endsWith('.test.mjs')) tests.push(path);
}
// Include the standalone secondary Admin proof in the same inventory.
const requiredScriptTests = ['scripts/verify-secondary-admin.test.mjs'];
const allTests = [...tests, ...requiredScriptTests].sort();
const selectedTests = selectVerifyShard(allTests, shard);
if (selectedTests.length === 0) throw new Error('No test files selected');
if (shard) console.log('[verify] shard ' + shard.index + '/' + shard.total + ': running ' + selectedTests.length + '/' + allTests.length + ' test files');
const t2 = Date.now();
run(['--test', ...selectedTests]);
const testsMs = Date.now() - t2;
console.log('[verify] timings: check=' + checkMs + 'ms hubs=' + hubsMs + 'ms tests=' + testsMs + 'ms total=' + (Date.now() - t0) + 'ms');
