/**
 * Issue #668 policy comparison. Inputs are data from a trusted collector or a
 * historical fixture. This evaluator never authorizes a merge or deployment.
 */
import {createHash} from 'node:crypto';
import {classifyAdaptiveRisk} from './council-adaptive-governance.mjs';
import {classifyTrustedRisk} from './council-trusted-gate.mjs';
import {ULTRON_REPOSITORY, ULTRON_REPOSITORY_ID} from './github-principal-policy.mjs';
import {mergeChangeInventory} from './merge-change-inventory.mjs';

const SHA = /^[a-f0-9]{40}$/;
const sourceFile = /\.(?:mjs|cjs|js|ts|tsx|jsx)$/i;
const testFile = /^(?:test\/|cloudflare\/[^/]+\/test\/).*\.test\.(?:mjs|cjs|js|ts|tsx|jsx)$/i;
const documentation = /^(?:docs\/.*\.(?:md|txt)|README\.md|CHANGELOG\.md)$/i;
const evidenceFile = /^evidence\/.*\.json$/i;
const migration = /(?:^|\/)(?:migrations?|schema)\/|\.sql$/i;
const rootFile = /^src\/council-[^/]+\.mjs$/;
const assessment = 'src/council-assessment-view.mjs';
const assessmentTest = 'test/council-inventory-report-artifact.test.mjs';
const hardEffects = new Set(['repo-visibility', 'billing', 'credential', 'destructive-ddl',
  'audit-receipt-deletion', 'trust-root']);
const unchangedMode = (entry) => entry.oldMode === '100644' && entry.newMode === '100644';
const canonicalRepo = (repo) => repo?.id === ULTRON_REPOSITORY_ID && repo.full_name === ULTRON_REPOSITORY;
const sameRevision = (evidence, headSha, baseSha) => evidence?.headSha === headSha && evidence.baseSha === baseSha;

function verifiedTexts(entry, texts) {
  if (!unchangedMode(entry)) return false;
  // Verify Git's existing blob IDs. patchDigest uses the shared SHA-256 inventory.
  return [[texts?.before, entry.oldSha], [texts?.after, entry.newSha]].every(([value, sha]) =>
    typeof value === 'string' && Buffer.byteLength(value) <= 64_000 &&
    createHash('sha1').update('blob ' + Buffer.byteLength(value) + '\0').update(value).digest('hex') === sha);
}

function replaceOnce(text, before, after) {
  const index = text.indexOf(before);
  return index >= 0 && index === text.lastIndexOf(before) ? text.replace(before, () => after) : text;
}

function isAssessmentCopyEdit(before, after) {
  const oldCopy = "**Patch coverage:** '+v.patchCoverage+'; **Static analysis:** ";
  const newCopy = "**Patch coverage:** '+v.patchCoverage+' (prompt diff excerpt; not test coverage); **Static analysis:** ";
  return replaceOnce(before.replace(/^\uFEFF/, ''), oldCopy, newCopy) === after && before !== after;
}

function isAssessmentAssertionEdit(before, after) {
  const oldAssertion = String.raw` assert.match(report,/Patch coverage:\*\* partial/);`;
  const newAssertion = String.raw` assert.match(report,/Patch coverage:\*\* partial \(prompt diff excerpt; not test coverage\)/);`;
  return before !== after && replaceOnce(before, oldAssertion, newAssertion) === after;
}

function verifiedCopyEdit(entry, texts) {
  if (entry.path !== assessment && entry.path !== assessmentTest) return false;
  if (!verifiedTexts(entry, texts)) return false;
  return entry.path === assessment ? isAssessmentCopyEdit(texts.before, texts.after) :
    isAssessmentAssertionEdit(texts.before, texts.after);
}

function isCouncilArtifactEdit(before, after) {
  // Pin both the uploader and its existing literal inputs. All other bytes
  // must match, including triggers, permissions, expressions and retention.
  const uploader = '        uses: actions/upload-artifact@b7c566a772e6b6bfb58ed0dc250532a479d7789f # v6.0.0\n' +
    '        with:\n';
  const options = '          if-no-files-found: ignore\n          retention-days: 30\n';
  const signed = uploader + '          name: council-signed-role-evidence-${{ github.run_id }}\n' +
    '          path: |\n            council-role-attestations.json\n' +
    '            council-role-attestation-verification.json\n            council-receipt.json\n';
  const review = uploader + '          name: council-live-review-${{ github.run_id }}\n' +
    '          path: |\n            council-live-review-result.json\n            council-hold-remediation.json\n';
  const addSigned = (text) => replaceOnce(text, signed + options, signed + '            council-members.json\n' + options);
  const addReview = (text) => replaceOnce(text, review + options,
    review.replace('            council-live-review-result.json\n',
      '            council-release-gate.json\n            council-live-review-result.json\n') + options);
  return before !== after && [addSigned(before), addReview(before), addReview(addSigned(before))].includes(after);
}

function pathTier(entry, protectedPaths, texts, copyOnly) {
  const path = entry.path;
  const safeMode = entry.newMode !== '100755' && (entry.oldMode === '000000' || entry.oldMode === '100644');
  if (path === '.github/workflows/council-required-status.yml' && verifiedTexts(entry, texts) &&
    isCouncilArtifactEdit(texts.before, texts.after)) return 1;
  if (copyOnly) return 1;
  if (rootFile.test(path) || protectedPaths.has(path) || (evidenceFile.test(path) && entry.newMode === '000000')) return 3;
  if (safeMode && documentation.test(path)) return 0;
  if (safeMode && (testFile.test(path) || evidenceFile.test(path) || /^cloud\/hatchable\/public\/[^/]+\.css$/.test(path))) return 1;
  return 2;
}

// The graph must use the same repository-relative paths as the merge inventory.
// An alias could otherwise hide a reachable change from the exact path lookup.
function validGraphPath(path) {
  if (typeof path !== 'string' || path.length > 240 || !/^[A-Za-z0-9_./-]+$/.test(path)) return false;
  for (const part of path.split('/')) if (!part || part === '.' || part === '..') return false;
  return true;
}

function protectedReachable(graph, headSha, baseSha) {
  // The collector must account for the protected roots and their imports in
  // both trees, including unresolved edges. This module cannot attest coverage.
  if (!sameRevision(graph, headSha, baseSha) || graph.complete !== true ||
    !Array.isArray(graph.roots) || graph.roots.length < 1 || graph.roots.length > 200 ||
    !graph.imports || typeof graph.imports !== 'object' || Array.isArray(graph.imports)) return null;
  const visited = new Set();
  const pending = [...graph.roots];
  for (let i = 0; i < pending.length; i += 1) {
    const path = pending[i];
    if (visited.has(path)) continue;
    if (!validGraphPath(path) || !Object.hasOwn(graph.imports, path)) return null;
    const dependencies = graph.imports[path];
    if (!Array.isArray(dependencies) || pending.length + dependencies.length > 10_000) return null;
    visited.add(path);
    for (const dep of dependencies) pending.push(dep);
  }
  return visited;
}

function screeningReports(taint, paths, prNumber, headSha) {
  if (paths.length === 0) return [];
  if (taint?.schema !== 'ultron.council-taint-evidence.v1' || taint.complete !== true ||
    taint.prNumber !== prNumber || taint.sourceSha !== headSha || taint.candidateFiles !== paths.length ||
    taint.scannedFiles !== paths.length || taint.reports?.length !== paths.length || !Array.isArray(taint.reports)) return null;
  const reports = new Map(taint.reports.map((report) => [report?.file, report]));
  return paths.every((path) => {
    const report = reports.get(path);
    return report && Array.isArray(report.findings) && Number.isSafeInteger(report.unknownCount) && report.unknownCount >= 0 &&
      ((report.status === 'findings' && report.findings.length > 0) ||
        (report.status === 'unknown' && report.unknownCount > 0) ||
        (report.status === 'no-known-flow' && report.unknownCount === 0));
  }) ? paths.map((path) => reports.get(path)) : null;
}

/**
 * inventory.entries is the complete, independently observed raw Git change
 * inventory for the supplied revisions. Its digest excludes commit identities.
 * Equal digests are diagnostic lineage, with both blob IDs and modes bound.
 */
export function evaluateCouncilPolicyShadow({pr, inventory, sourceTexts, taint, reachability, effects = []} = {}) {
  const headSha = pr?.head?.sha;
  const baseSha = pr?.base?.sha;
  const prNumber = pr?.number;
  const details = {schema: 'ultron.council-policy-shadow.v1', mode: 'shadow', authorizesMerge: false,
    prNumber, headSha, baseSha, patchDigest: null, legacyPathTier: null, tier: null};
  const finish = (decision, reason, additional = {}) => Object.freeze({...details, decision, reason, ...additional});
  const validTarget = typeof headSha === 'string' && typeof baseSha === 'string' && SHA.test(headSha) &&
    SHA.test(baseSha) && headSha !== baseSha && Number.isSafeInteger(prNumber) && prNumber > 0 &&
    pr.base.ref === 'main' && canonicalRepo(pr.head.repo) && canonicalRepo(pr.base.repo);
  if (!validTarget || !sameRevision(inventory, headSha, baseSha) || inventory.prNumber !== prNumber ||
    inventory.complete !== true) return finish('needs-evidence', 'inventory-unverified');
  try {
    details.patchDigest = mergeChangeInventory(inventory.entries).digest;
  } catch {
    return finish('needs-evidence', 'inventory-unverified');
  }
  const entries = [...inventory.entries].sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  const files = entries.map((entry) => ({filename: entry.path}));
  const changed = {files, filesComplete: true};
  details.legacyPathTier = classifyAdaptiveRisk(changed).tier;
  const protectedPaths = new Set(classifyTrustedRisk(changed).securityPaths);
  const copyOnly = new Set(entries.filter((entry) => verifiedCopyEdit(entry, sourceTexts?.[entry.path]))
    .map((entry) => entry.path));
  const tiers = entries.map((entry) => pathTier(entry, protectedPaths, sourceTexts?.[entry.path], copyOnly.has(entry.path)));
  details.tier = Math.max(...tiers);
  if (details.tier === 3 || (Array.isArray(effects) && effects.some((effect) => hardEffects.has(effect)))) {
    return finish('owner-required', 'hard-boundary', {tier: 3});
  }
  if (!Array.isArray(effects) || effects.some((effect) => effect !== 'non-destructive-ddl') ||
    (entries.some((entry) => migration.test(entry.path)) && !effects.includes('non-destructive-ddl'))) {
    return finish('needs-evidence', 'change-effects-unverified');
  }

  const scannedPaths = entries.filter((entry) => entry.newMode !== '000000' && sourceFile.test(entry.path))
    .map((entry) => entry.path);
  const reports = screeningReports(taint, scannedPaths, prNumber, headSha);
  if (!reports) return finish('needs-evidence', 'source-screening-unverified');
  if (reports.some((report) => report.findings.some((finding) =>
    finding?.kind === 'taint-flow' || finding?.kind === 'unconditional-sink'))) {
    return finish('blocked', 'confirmed-taint-finding');
  }
  if (reports.some((report) => report.findings.length > 0)) return finish('needs-evidence', 'unclassified-source-finding');
  const unknownPaths = reports.filter((report) => report.unknownCount > 0).map((report) => report.file);
  const requiresGraph = unknownPaths.filter((path) => !copyOnly.has(path));
  if (requiresGraph.length > 0) {
    const reachable = protectedReachable(reachability, headSha, baseSha);
    if (!reachable) return finish('needs-evidence', 'protected-reachability-unverified');
    if (requiresGraph.some((path) => reachable.has(path))) {
      return finish('owner-required', 'unknown-reaches-protected-sink', {tier: 3});
    }
  }
  return finish('classified', 'shadow-policy-only', {advisoryUnknownPaths: Object.freeze(unknownPaths)});
}
