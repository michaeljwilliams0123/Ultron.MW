import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateNativeReleaseDecision } from '../src/native-release-decision.mjs';

const VALID_VERSION = 'fb9dca18-1111-4222-8333-444455556666';
const VALID_SHA = 'c30a76b244750dfda807401d432b29e331977451';
const OTHER_SHA = '763c334f9b56677a7bec8988947f5c9d8b864778';
const VALID_DIGEST = 'sha256:' + 'a'.repeat(64);
const NOW = '2026-12-28T01:00:00Z';

function baseInput(overrides = {}) {
  return {
    version: VALID_VERSION,
    mainSha: VALID_SHA,
    liveWorkerDigest: VALID_DIGEST,
    signedArtifact: { verified: true, sourceSha: VALID_SHA, digest: VALID_DIGEST },
    councilApproval: {
      appSlug: 'ultron-council-gate',
      conclusion: 'success',
      approvedRoles: 7,
      requiredRoles: 7,
      sourceSha: VALID_SHA,
    },
    receipt: {
      receiptId: 21,
      target: `cf-edge-shield-${VALID_VERSION}`,
      receiptSha: VALID_SHA,
      artifactDigest: VALID_DIGEST,
      createdAt: '2026-12-28T00:55:00Z',
    },
    nowIso: NOW,
    ...overrides,
  };
}

function validDelegated(overrides = {}) {
  return {
    mode: 'delegated-standing',
    publisherAppSlug: 'ultron-council-gate',
    riskTier: 1,
    enrollmentVerified: true,
    enrollmentId: 'enr-passkey-20261228-01',
    policyVersion: 4,
    activated: true,
    revoked: false,
    ciVerified: true,
    incrementalSpendUsd: 0,
    sourceSha: VALID_SHA,
    expiresAt: '2027-01-28T00:00:00Z',
    ...overrides,
  };
}

test('approves unanimous 7/7 council release decision', () => {
  const out = evaluateNativeReleaseDecision(baseInput());
  assert.equal(out.decision, 'approved');
  assert.equal(out.authorizesCutover, true);
  assert.equal(out.admissionKind, 'council-unanimous');
  assert.deepEqual(out.blockingReasons, []);
});

test('holds when council approval is missing and no delegated decision is given', () => {
  const out = evaluateNativeReleaseDecision(baseInput({ councilApproval: null }));
  assert.equal(out.decision, 'held');
  assert.equal(out.authorizesCutover, false);
  assert.equal(out.admissionKind, null);
  assert.ok(out.blockingReasons.includes('council-approval-missing'));
});

test('holds on non-unanimous council without delegated decision', () => {
  const out = evaluateNativeReleaseDecision(
    baseInput({ councilApproval: { ...baseInput().councilApproval, approvedRoles: 6 } })
  );
  assert.equal(out.decision, 'held');
  assert.ok(out.blockingReasons.includes('council-not-unanimous'));
});

test('holds on stale or future receipt timestamps', () => {
  const stale = evaluateNativeReleaseDecision(
    baseInput({ receipt: { ...baseInput().receipt, createdAt: '2026-12-01T00:00:00Z' } })
  );
  assert.ok(stale.blockingReasons.includes('receipt-stale'));

  const future = evaluateNativeReleaseDecision(
    baseInput({ receipt: { ...baseInput().receipt, createdAt: '2026-12-28T02:00:00Z' } })
  );
  assert.ok(future.blockingReasons.includes('receipt-timestamp-future'));
});

test('holds on artifact or source digest mismatch', () => {
  const out = evaluateNativeReleaseDecision(
    baseInput({ signedArtifact: { verified: true, sourceSha: OTHER_SHA, digest: 'sha256:' + 'b'.repeat(64) } })
  );
  assert.equal(out.decision, 'held');
  assert.ok(out.blockingReasons.includes('signed-artifact-source-mismatch'));
  assert.ok(out.blockingReasons.includes('signed-artifact-digest-mismatch'));
});

test('approves verified Tier 1/2 delegated-standing decision tied to squash mainSha', () => {
  const out = evaluateNativeReleaseDecision(
    baseInput({ councilApproval: null, delegatedDecision: validDelegated({ riskTier: 2 }) })
  );
  assert.equal(out.decision, 'approved');
  assert.equal(out.authorizesCutover, true);
  assert.equal(out.admissionKind, 'delegated-standing');
  assert.equal(out.enrollmentId, 'enr-passkey-20261228-01');
  assert.equal(out.policyVersion, 4);
  assert.equal(out.riskTier, 2);
});

test('rejects Tier 3 changes under delegated-standing', () => {
  const out = evaluateNativeReleaseDecision(
    baseInput({ councilApproval: null, delegatedDecision: validDelegated({ riskTier: 3 }) })
  );
  assert.equal(out.decision, 'held');
  assert.equal(out.authorizesCutover, false);
  assert.ok(out.blockingReasons.includes('delegated-tier3-requires-owner'));
});

test('rejects unactivated, revoked, expired, shadow, paid, and wrong-sha delegated decisions', () => {
  const cases = [
    ['delegated-enrollment-not-activated', { activated: false }],
    ['delegated-enrollment-revoked', { revoked: true }],
    ['delegated-enrollment-expired', { expiresAt: '2026-12-28T00:00:00Z' }],
    ['delegated-mode-invalid', { mode: 'shadow' }],
    ['delegated-nonzero-spend-rejected', { incrementalSpendUsd: 0.01 }],
    ['delegated-source-mismatch', { sourceSha: OTHER_SHA }],
    ['delegated-untrusted-publisher', { publisherAppSlug: 'some-other-app' }],
    ['delegated-ci-unverified', { ciVerified: false }],
    ['delegated-enrollment-unverified', { enrollmentVerified: false }],
  ];
  for (const [expectedReason, patch] of cases) {
    const out = evaluateNativeReleaseDecision(
      baseInput({ councilApproval: null, delegatedDecision: validDelegated(patch) })
    );
    assert.equal(out.decision, 'held', `Expected held for ${expectedReason}`);
    assert.equal(out.authorizesCutover, false);
    assert.ok(out.blockingReasons.includes(expectedReason), `Missing ${expectedReason}, got ${out.blockingReasons}`);
  }
});
