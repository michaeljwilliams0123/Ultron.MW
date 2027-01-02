#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const SHA = /^[0-9a-f]{40}$/;

export async function describeCloudflareRelease(sourceSha, artifactPath) {
  if (!SHA.test(sourceSha || '')) throw Error('invalid-source-sha');
  const artifact = await readFile(artifactPath);
  const artifactDigest = 'sha256:' + createHash('sha256').update(artifact).digest('hex');
  const tagHash = createHash('sha256').update(sourceSha + '\n' + artifactDigest).digest('hex');
  return {
    sourceSha,
    artifactDigest,
    tag: 'ultron-main-' + tagHash,
    artifactPath,
    artifactBytes: artifact.byteLength,
  };
}

const runningAsScript = process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href;
if (runningAsScript) {
  const [sourceSha, artifactPath] = process.argv.slice(2);
  if (!sourceSha || !artifactPath) {
    console.error('Usage: node scripts/cloudflare-release-tag.mjs <source-sha> <artifact-path>');
    process.exitCode = 2;
  } else {
    console.log(JSON.stringify(await describeCloudflareRelease(sourceSha, artifactPath), null, 2));
  }
}
