/**
 * Combines independent release-acceptance evidence into a fail-closed decision.
 * Never mutates state or grants deployment authority; returns decision='approved'
 * only when all four independent gates match the exact executing Worker and commit.
 */
const SHA40 = /^[0-9a-f]{40}$/;
const SHA256_DIGEST = /^sha256:[0-9a-f]{64}$/;
const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const POS_INT = /^[1-9][0-9]*$/;
const DEFAULT_MAX_RECEIPT_AGE_MS = 7 * 24 * 60 * 60 * 1000;

function validIsoMs(value) {
  if (typeof value !== 'string') return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

export function evaluateNativeReleaseDecision(input = {}) {
  const reasons = [];
  const {
    version,
    mainSha,
    liveWorkerDigest,
    signedArtifact,
    councilApproval,
    receipt,
    nowIso,
    maxReceiptAgeMs = DEFAULT_MAX_RECEIPT_AGE_MS,
  } = input;

  if (typeof version !== 'string' || !UUID.test(version)) {
    reasons.push('invalid-worker-version');
  }
  const expectedTarget = typeof version === 'string' && UUID.test(version)
    ? `cf-edge-shield-${version}`
    : null;

  if (typeof mainSha !== 'string' || !SHA40.test(mainSha)) {
    reasons.push('invalid-main-sha');
  }
  if (typeof liveWorkerDigest !== 'string' || !SHA256_DIGEST.test(liveWorkerDigest)) {
    reasons.push('invalid-live-worker-digest');
  }

  // Gate 1: Verified signed artifact built from exact mainSha matching live Worker JS
  if (!signedArtifact || signedArtifact.verified !== true) {
    reasons.push('signed-artifact-unverified');
  } else {
    if (!SHA40.test(signedArtifact.sourceSha || '') || signedArtifact.sourceSha !== mainSha) {
      reasons.push('signed-artifact-source-mismatch');
    }
    if (!SHA256_DIGEST.test(signedArtifact.digest || '') || signedArtifact.digest !== liveWorkerDigest) {
      reasons.push('signed-artifact-digest-mismatch');
    }
  }

  // Gate 2: Protected Council 7/7 approval from ultron-council-gate on exact mainSha
  if (!councilApproval) {
    reasons.push('council-approval-missing');
  } else {
    if (councilApproval.appSlug !== 'ultron-council-gate') {
      reasons.push('council-untrusted-publisher');
    }
    if (councilApproval.conclusion !== 'success' || councilApproval.approvedRoles !== 7 || councilApproval.requiredRoles !== 7) {
      reasons.push('council-not-unanimous');
    }
    if (!SHA40.test(councilApproval.sourceSha || '') || councilApproval.sourceSha !== mainSha) {
      reasons.push('council-source-mismatch');
    }
  }

  // Gate 3: Authorized Neon deployment receipt matching target, digest, source, and freshness
  if (!receipt) {
    reasons.push('deployment-receipt-missing');
  } else {
    if (!POS_INT.test(String(receipt.receiptId || ''))) {
      reasons.push('receipt-id-invalid');
    }
    if (!expectedTarget || receipt.target !== expectedTarget) {
      reasons.push('receipt-target-mismatch');
    }
    if (!SHA40.test(receipt.receiptSha || '') || receipt.receiptSha !== mainSha) {
      reasons.push('receipt-source-mismatch');
    }
    if (!SHA256_DIGEST.test(receipt.artifactDigest || '') || receipt.artifactDigest !== liveWorkerDigest) {
      reasons.push('receipt-digest-mismatch');
    }
    const createdMs = validIsoMs(receipt.createdAt);
    const nowMs = validIsoMs(nowIso);
    if (createdMs === null || nowMs === null) {
      reasons.push('receipt-timestamp-invalid');
    } else if (createdMs > nowMs) {
      reasons.push('receipt-timestamp-future');
    } else if (nowMs - createdMs > maxReceiptAgeMs) {
      reasons.push('receipt-stale');
    }
  }

  if (reasons.length > 0) {
    return Object.freeze({
      decision: 'held',
      authorizesCutover: false,
      target: expectedTarget,
      mainSha: typeof mainSha === 'string' ? mainSha : null,
      blockingReasons: Object.freeze(reasons),
    });
  }

  return Object.freeze({
    decision: 'approved',
    authorizesCutover: true,
    target: expectedTarget,
    mainSha,
    receiptId: String(receipt.receiptId),
    artifactDigest: liveWorkerDigest,
    blockingReasons: Object.freeze([]),
  });
}
