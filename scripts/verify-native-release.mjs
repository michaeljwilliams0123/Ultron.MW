#!/usr/bin/env node
import { pathToFileURL } from 'node:url';

const SHA = /^[0-9a-f]{40}$/;
const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const DIGEST = /^sha256:[0-9a-f]{64}$/;
const ENDPOINT = 'https://ultron-edge-shield.mahoraga-mjw0123.workers.dev/api/brain/release-proof';

export async function verifyNativeRelease({
  sourceSha,
  endpoint = ENDPOINT,
  fetchImpl = fetch,
} = {}) {
  if (!SHA.test(sourceSha || '')) throw Error('invalid-source-sha');
  const response = await fetchImpl(endpoint, {
    method: 'GET',
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
    headers: { accept: 'application/json' },
  });
  const text = await response.text();
  if (text.length > 65536) throw Error('release-proof-response-over-limit');
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    throw Error('release-proof-invalid-json');
  }
  if (response.status !== 200 || body?.status !== 'verified' ||
      body?.reason !== 'exact-cloudflare-neon-release' ||
      body?.commitSha !== sourceSha || body?.receiptSha !== sourceSha ||
      typeof body?.receiptId !== 'string' || !/^[1-9][0-9]*$/.test(body.receiptId) ||
      !body?.target || body.target !== 'cf-edge-shield-' + body.version ||
      !UUID.test(body?.version || '') || !DIGEST.test(body?.artifactDigest || '') ||
      !/^ultron-main-[0-9a-f]{64}$/.test(body?.tag || '')) {
    return { ok: false, sourceSha, endpoint, httpStatus: response.status, proof: body };
  }
  return { ok: true, sourceSha, endpoint, httpStatus: response.status, proof: body };
}

const runningAsScript = process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href;
if (runningAsScript) {
  const result = await verifyNativeRelease({ sourceSha: process.env.SOURCE_SHA });
  console.log(JSON.stringify(result));
  if (!result.ok) process.exitCode = 1;
}
