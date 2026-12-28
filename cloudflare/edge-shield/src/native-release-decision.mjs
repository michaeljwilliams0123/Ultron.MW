/**
 * Combines independent release-acceptance evidence into a fail-closed decision.
 * Never mutates state or grants deployment authority; returns decision='approved'
 * only when all independent gates match the exact executing Worker and commit.
 *
 * Supports three distinct admission paths:
 * - council-unanimous: trusted ultron-council-gate 7/7 success on exact mainSha
 * - delegated-standing: Tier 0-2 routine release backed by a verified, activated,
 *   non-revoked, $0-capped standing enrollment tied to the exact squash commit
 * Tier 3 changes are never eligible for delegated-standing admission.
 */
const SHA40 = /^[0-9a-f]{40}$/;
const SHA256_DIGEST = /^sha256:[0-9a-f]{64}$/;
const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const POS_INT = /^[1-9][0-9]*$/;
const DEFAULT_MAX_RECEIPT_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const TRUSTED_PUBLISHER = 'ultron-council-gate';

function validIsoMs(value) {
  if (typeof value !== 'string') return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

function evaluateDelegatedAdmission(delegatedDecision, { mainSha, nowMs }) {
  const errors = [];
  if (delegatedDecision.mode !== 'delegated-standing') {
    errors.push('delegated-mode-invalid');
  }
  if (delegatedDecision.publisherAppSlug !== TRUSTED_PUBLISHER) {
    errors.push('delegated-untrusted-publisher');
  }
  if (!Number.isSafeInteger(delegatedDecision.riskTier) || delegatedDecision.riskTier < 0 || delegatedDecision.riskTier > 2) {
    errors.push(
      delegatedDecision.riskTier === 3
        ? 'delegated-tier3-requires-owner'
        : 'delegated-risk-tier-invalid'
    );
  }
  if (delegatedDecision.enrollmentVerified !== true) {
    errors.push('delegated-enrollment-unverified');
  }
  if (typeof delegatedDecision.enrollmentId !== 'string' || !delegatedDecision.enrollmentId.trim()) {
    errors.push('delegated-enrollment-id-missing');
  }
  if (!Number.isSafeInteger(delegatedDecision.policyVersion) || delegatedDecision.policyVersion < 1) {
    errors.push('delegated-policy-version-invalid');
  }
  if (delegatedDecision.activated !== true) {
    errors.push('delegated-enrollment-not-activated');
  }
  if (delegatedDecision.revoked !== false) {
    errors.push('delegated-enrollment-revoked');
  }
  if (delegatedDecision.ciVerified !== true) {
    errors.push('delegated-ci-unverified');
  }
  if (delegatedDecision.incrementalSpendUsd !== 0) {
    errors.push('delegated-nonzero-spend-rejected');
  }
  if (!SHA40.test(delegatedDecision.sourceSha || '') || delegatedDecision.sourceSha !== mainSha) {
    errors.push('delegated-source-mismatch');
  }
  const expiresMs = validIsoMs(delegatedDecision.expiresAt);
  if (expiresMs === null) {
    errors.push('delegated-expiry-invalid');
  } else if (nowMs === null || expiresMs <= nowMs) {
    errors.push('delegated-enrollment-expired');
  }
  return errors;
}

export function evaluateNativeReleaseDecision(input = {}) {
  const reasons = [];
  const {
    version,
    mainSha,
    liveWorkerDigest,
    signedArtifact,
    councilApproval,
    delegatedDecision,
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

  // Gate 2: Protected Council 7/7 unanimous approval OR verified Tier 0-2 delegated decision
  const nowMs = validIsoMs(nowIso);
  let admissionKind = null;
  const councilPresent = Boolean(councilApproval);
  const councilOk = councilPresent
    && councilApproval.appSlug === TRUSTED_PUBLISHER
    && councilApproval.conclusion === 'success'
    && councilApproval.approvedRoles === 7
    && councilApproval.requiredRoles === 7
    && SHA40.test(councilApproval.sourceSha || '')
    && councilApproval.sourceSha === mainSha;

  if (councilOk) {
    admissionKind = 'council-unanimous';
  } else if (delegatedDecision) {
    const delegatedErrors = evaluateDelegatedAdmission(delegatedDecision, { mainSha, nowMs });
    if (delegatedErrors.length === 0) {
      admissionKind = 'delegated-standing';
    } else {
      reasons.push(...delegatedErrors);
    }
  } else if (!councilPresent) {
    reasons.push('council-approval-missing');
  } else {
    if (councilApproval.appSlug !== TRUSTED_PUBLISHER) {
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
      admissionKind: null,
      target: expectedTarget,
      mainSha: typeof mainSha === 'string' ? mainSha : null,
      blockingReasons: Object.freeze(reasons),
    });
  }

  return Object.freeze({
    decision: 'approved',
    authorizesCutover: true,
    admissionKind,
    target: expectedTarget,
    mainSha,
    receiptId: String(receipt.receiptId),
    artifactDigest: liveWorkerDigest,
    ...(admissionKind === 'delegated-standing'
      ? {
          enrollmentId: delegatedDecision.enrollmentId,
          policyVersion: delegatedDecision.policyVersion,
          riskTier: delegatedDecision.riskTier,
        }
      : {}),
    blockingReasons: Object.freeze([]),
  });
}
