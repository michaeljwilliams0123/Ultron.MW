import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateNativeReleaseDecision } from '../src/native-release-decision.mjs';

const MAIN = '763c334f9b56677a7bec8988947f5c9d8b864778';
const OLD_SRC = '16fa4eec00000000000000000000000000000000';
const VERSION = 'fb9dca18-0000-4000-8000-000000000001';
const DIGEST = 'sha256:da2354fba4d8ccb36c5e77525c9be316c000f3d8cff3d7681060e529c02b178a';

function validInput() {
  return {
    version: VERSION,
    mainSha: MAIN,
    liveWorkerDigest: DIGEST,
    nowIso: '2026-12-27T22:55:00Z',
    signedArtifact: { verified: true, sourceSha: MAIN, digest: DIGEST },
    councilApproval: {
      appSlug: 'ultron-council-gate',
      conclusion: 'success',
      approvedRoles: 7,
      requiredRoles: 7,
      sourceSha: MAIN,
    },
    receipt: {
      receiptId: '20',
      target: `cf-edge-shield-${VERSION}`,
      receiptSha: MAIN,
      artifactDigest: DIGEST,
      createdAt: '2026-12-27T18:00:00Z',
    },
  };
}

test('approves only when signed artifact, protected Council 7/7, and fresh authorized receipt all match', () => {
  const res = evaluateNativeReleaseDecision(validInput());
  assert.equal(res.decision, 'approved');
  assert.equal(res.authorizesCutover, true);
  assert.equal(res.receiptId, '20');
  assert.deepEqual(res.blockingReasons, []);
});

test('holds when receipt records an earlier source commit (16fa4eec vs 763c334f)', () => {
  const input = validInput();
  input.receipt.receiptSha = OLD_SRC;
  const res = evaluateNativeReleaseDecision(input);
  assert.equal(res.decision, 'held');
  assert.equal(res.authorizesCutover, false);
  assert.ok(res.blockingReasons.includes('receipt-source-mismatch'));
});

test('holds when Council approval is missing, non-unanimous, or from untrusted app', () => {
  const input = validInput();
  input.councilApproval = { appSlug: 'github-actions', conclusion: 'failure', approvedRoles: 6, requiredRoles: 7, sourceSha: MAIN };
  const res = evaluateNativeReleaseDecision(input);
  assert.equal(res.decision, 'held');
  assert.ok(res.blockingReasons.includes('council-untrusted-publisher'));
  assert.ok(res.blockingReasons.includes('council-not-unanimous'));
});

test('holds when signed artifact is unverified or digest mismatches live Worker JS', () => {
  const input = validInput();
  input.signedArtifact = { verified: false, sourceSha: MAIN, digest: 'sha256:' + '0'.repeat(64) };
  const res = evaluateNativeReleaseDecision(input);
  assert.equal(res.decision, 'held');
  assert.ok(res.blockingReasons.includes('signed-artifact-unverified'));
});

test('holds when receipt timestamp is stale or future-dated', () => {
  const stale = validInput();
  stale.receipt.createdAt = '2026-12-01T00:00:00Z';
  assert.ok(evaluateNativeReleaseDecision(stale).blockingReasons.includes('receipt-stale'));

  const future = validInput();
  future.receipt.createdAt = '2026-12-28T00:00:00Z';
  assert.ok(evaluateNativeReleaseDecision(future).blockingReasons.includes('receipt-timestamp-future'));
});
