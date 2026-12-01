import { readdir } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifyGitHubs } from '../src/git-hubs.mjs';
import { parseVerifyShard, selectVerifyShard } from './verify-sharding.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
async function sourceFiles(directory) {
  const entries = await readdir(resolve(root, directory), { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const path = directory + '/' + entry.name;
    if (entry.isDirectory()) files.push(...await sourceFiles(path));
    else if (/\.(mjs|js)$/.test(entry.name)) files.push(path);
  }
  return files.sort();
}
function run(args) {
  const result = spawnSync(process.execPath, args, { cwd: root, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status || 1);
}

const shard = parseVerifyShard(process.argv.slice(2), process.env);
const t0 = Date.now();
for (const directory of ['src', 'docs', 'scripts', 'test']) {
  for (const path of await sourceFiles(directory)) run(['--check', path]);
}
const checkMs = Date.now() - t0;

const t1 = Date.now();
const hubs = await verifyGitHubs(root);
console.log('Git-backed hubs verified:', hubs.accepted, hubs.indexSha256);
const hubsMs = Date.now() - t1;

const tests = (await sourceFiles('test')).filter(path => path.endsWith('.test.mjs'));
// The standalone secondary Admin proof tests live under scripts; include them in
// the required exact-head Verify job rather than relying on an optional npm script.
const requiredScriptTests = ['scripts/verify-secondary-admin.test.mjs'];
const allTests = [...tests, ...requiredScriptTests].sort();
const selectedTests = selectVerifyShard(allTests, shard);
if (shard) {
  console.log(`[verify] shard ${shard.index}/${shard.total}: running ${selectedTests.length}/${allTests.length} test files`);
}
if (selectedTests.length === 0) {
  throw new Error(`No test files selected for shard ${shard ? `${shard.index}/${shard.total}` : 'all'}`);
}
const t2 = Date.now();
run(['--test', ...selectedTests]);
const testsMs = Date.now() - t2;
console.log(`[verify] timings: check=${checkMs}ms hubs=${hubsMs}ms tests=${testsMs}ms total=${Date.now() - t0}ms`);
