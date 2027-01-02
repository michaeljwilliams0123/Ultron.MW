import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describeCloudflareRelease } from '../scripts/cloudflare-release-tag.mjs';

test('Cloudflare release tag binds exact source and artifact bytes', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'ultron-release-tag-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const artifactPath = join(dir, 'index.js');
  await writeFile(artifactPath, 'export default { fetch() { return new Response("ok"); } };\\n');
  const sourceSha = 'a'.repeat(40);
  const one = await describeCloudflareRelease(sourceSha, artifactPath);
  assert.match(one.artifactDigest, /^sha256:[0-9a-f]{64}$/);
  assert.match(one.tag, /^ultron-main-[0-9a-f]{64}$/);
  assert.ok(one.artifactBytes > 0);
  await writeFile(artifactPath, 'export default { fetch() { return new Response("changed"); } };\\n');
  const two = await describeCloudflareRelease(sourceSha, artifactPath);
  assert.notEqual(two.artifactDigest, one.artifactDigest);
  assert.notEqual(two.tag, one.tag);
  await assert.rejects(describeCloudflareRelease('bad', artifactPath), /invalid-source-sha/);
});
