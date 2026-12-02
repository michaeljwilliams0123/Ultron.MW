/**
 * Diagnostic projection only. The caller must independently authenticate the
 * source record and current head/base. This function cannot authorize a merge,
 * resolve a finding, prove a review, or alter the trusted gate.
 */
const SHA = /^[a-f0-9]{40}$/;
const REVIEW = new Set(['tier-quorum-not-met', 'multiple-model-outages']);
const EVIDENCE = new Set([
  'changed-file-inventory-incomplete', 'target-provenance-invalid',
  'exact-head-ci-incomplete', 'role-attestations-unverified',
  'role-evidence-incomplete', 'source-screening-incomplete',
  'source-screening-coverage-incomplete', 'material-or-unclassified-source-finding',
  'duplicate-or-unknown-role', 'duplicate-or-unknown-publication',
  'legacy-role-count-mismatch', 'material-or-unclassified-role-dissent',
  'material-or-unclassified-model-dissent', 'unexplained-governor-hold',
  'inconsistent-governor-evidence'
]);
const ENHANCED = new Set(['critical-owner-authority-and-enhanced-validation-required',
  'enhanced-validation-required']);
const THRESHOLDS = [4, 5, 6, 7, 7];
function outageRole(role) {
  return role === 'Builder' || role === 'Skeptic' || role === 'Sentinel';
}
function validUnavailableModels(models) {
  if (!Array.isArray(models) || (models.length !== 2 && models.length !== 3)) return false;
  const first = models[0], second = models[1];
  if (!outageRole(first) || !outageRole(second) || first === second) return false;
  if (models.length === 2) return true;
  const third = models[2];
  return outageRole(third) && third !== first && third !== second;
}
export function describeMergeHold(observed, shadow) {
  const result = category => Object.freeze({
    schema: 'ultron.council-hold-diagnostic.v1',
    category, authorizesMerge: false, productionAccepted: false
  });
  if (!observed || typeof observed.sourceSha !== 'string' || !SHA.test(observed.sourceSha) ||
      typeof observed.baseSha !== 'string' || !SHA.test(observed.baseSha) ||
      !Number.isSafeInteger(observed.prNumber) || observed.prNumber < 1 ||
      shadow?.schema !== 'ultron.council-adaptive-shadow.v1' ||
      shadow.policyVersion !== 3 || shadow.mode !== 'shadow' ||
      shadow.authorizesMerge !== false || shadow.paidSpendAuthorizedUsd !== 0 ||
      shadow.sourceSha !== observed.sourceSha || shadow.baseSha !== observed.baseSha ||
      shadow.prNumber !== observed.prNumber ||
      !Number.isInteger(shadow.riskTier) || shadow.riskTier < 0 || shadow.riskTier > 4 ||
      !Number.isInteger(shadow.approvedCount) || shadow.approvedCount < 0 || shadow.approvedCount > 7 ||
      shadow.requiredCount !== THRESHOLDS[shadow.riskTier]) return result('unverified');
  if (shadow.decision === 'eligible') {
    return result(shadow.reason === 'shadow-quorum-satisfied' &&
      shadow.riskTier <= 2 && shadow.approvedCount >= shadow.requiredCount ?
      'shadow-eligible' : 'unverified');
  }
  if (shadow.decision !== 'held') return result('unverified');
  if (EVIDENCE.has(shadow.reason)) return result('evidence-required');
  if (ENHANCED.has(shadow.reason)) return result('enhanced-review');
  if (REVIEW.has(shadow.reason)) {
    if (shadow.reason === 'tier-quorum-not-met' && shadow.approvedCount >= shadow.requiredCount)
      return result('unverified');
    if (shadow.reason === 'multiple-model-outages' && !validUnavailableModels(shadow.unavailableModels))
      return result('unverified');
    return result(shadow.riskTier <= 2 ? 'review-friction' : 'enhanced-review');
  }
  return result('unverified');
}
