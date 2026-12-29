import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import test from 'node:test';
import {evaluateCouncilPolicyShadow} from '../src/council-policy-boundary.mjs';

const repo = {id: 1424939667, full_name: 'michaeljwilliams0123/Ultron.MW'};
const sha = (char) => char.repeat(40);
const head = sha('a');
const base = sha('b');
const blob = (source) => source === null ? sha('0') :
  createHash('sha1').update('blob ' + Buffer.byteLength(source) + '\0').update(source).digest('hex');
const file = (path, before = 'old\n', after = 'new\n') => ({path,
  oldMode: before === null ? '000000' : '100644', newMode: after === null ? '000000' : '100644',
  oldSha: blob(before), newSha: blob(after),
});
const report = (path, unknownCount = 0, findings = []) => ({
  file: path, unknownCount, findings, status: findings.length ? 'findings' : unknownCount ? 'unknown' : 'no-known-flow',
});
function input(number, entries, {sourceTexts = {}, reports = [], headSha = head, baseSha = base} = {}) {
  return {pr: {number, head: {sha: headSha, repo}, base: {sha: baseSha, ref: 'main', repo}},
    inventory: {headSha, baseSha, prNumber: number, complete: true, entries},
    taint: {schema: 'ultron.council-taint-evidence.v1', sourceSha: headSha, prNumber: number,
      complete: true, candidateFiles: reports.length, scannedFiles: reports.length, reports},
    sourceTexts};
}

const assessment = 'src/council-assessment-view.mjs';
const artifact = '.github/workflows/council-required-status.yml';
const testCheck = 'test/council-check-attempts.test.mjs';
const checks = 'src/council-check-attempts.mjs';
const release = 'cloudflare/edge-shield/src/native-release-decision.mjs';
const releaseTest = 'cloudflare/edge-shield/test/native-release-decision.test.mjs';
// Minimal source excerpts of the two historical text-only edits. The PR
// inventories and decisions below name the actual changed files.
const labelBefore = "\ufeffconst text = '**Patch coverage:** '+v.patchCoverage+'; **Static analysis:** '+v.scan;\n";
const labelAfter = "const text = '**Patch coverage:** '+v.patchCoverage+' (prompt diff excerpt; not test coverage); **Static analysis:** '+v.scan;\n";
const upload = '        uses: actions/upload-artifact@b7c566a772e6b6bfb58ed0dc250532a479d7789f # v6.0.0\n        with:\n';
const artifactBefore = [
  upload, '          name: council-signed-role-evidence-${{ github.run_id }}\n',
  '          path: |\n            council-role-attestations.json\n',
  '            council-role-attestation-verification.json\n            council-receipt.json\n',
  '          if-no-files-found: ignore\n          retention-days: 30\n',
  upload, '          name: council-live-review-${{ github.run_id }}\n',
  '          path: |\n            council-live-review-result.json\n            council-hold-remediation.json\n',
  '          if-no-files-found: ignore\n          retention-days: 30\n',
].join('');
const artifactAfter = artifactBefore
  .replace('            council-receipt.json\n', '            council-receipt.json\n            council-members.json\n')
  .replace('            council-live-review-result.json\n', '            council-release-gate.json\n            council-live-review-result.json\n');

test('#885 treats the exact display correction as Tier 1 even with unresolved AST diagnostics', () => {
  const reportTest = 'test/council-inventory-report-artifact.test.mjs';
  const oldAssertion = String.raw` assert.match(report,/Patch coverage:\*\* partial/);`;
  const newAssertion = String.raw` assert.match(report,/Patch coverage:\*\* partial \(prompt diff excerpt; not test coverage\)/);`;
  const payload = input(885, [file(assessment, labelBefore, labelAfter), file(reportTest, oldAssertion, newAssertion)], {
    sourceTexts: {[assessment]: {before: labelBefore, after: labelAfter}, [reportTest]: {before: oldAssertion, after: newAssertion}},
    reports: [report(assessment, 22), report(reportTest, 4)],
  });
  const result = evaluateCouncilPolicyShadow(payload);
  assert.equal(result.legacyPathTier, 4);
  assert.equal(result.tier, 1);
  assert.equal(result.decision, 'classified');
  assert.deepEqual(result.advisoryUnknownPaths, [assessment, reportTest]);
  assert.equal(result.authorizesMerge, false);
  payload.sourceTexts[reportTest].after += '\notherCode()';
  assert.equal(evaluateCouncilPolicyShadow(payload).decision, 'needs-evidence');
});

test('#894 permits only the verified literal additions to the two existing evidence uploads', () => {
  const read = (after, shownAfter = after) => evaluateCouncilPolicyShadow(input(894, [file(artifact, artifactBefore, after)], {
    sourceTexts: {[artifact]: {before: artifactBefore, after: shownAfter}},
  }));
  const result = read(artifactAfter);
  assert.equal(result.legacyPathTier, 4);
  assert.equal(result.tier, 1);
  assert.equal(result.decision, 'classified');
  for (const after of [artifactAfter + 'permissions: write-all\n',
    artifactAfter.replace('council-members.json', '${{ secrets.KEY }}'),
    artifactAfter.replace('retention-days: 30', 'retention-days: 90'),
    artifactAfter.replace('if-no-files-found: ignore', 'if-no-files-found: error')]) {
    assert.equal(read(after).decision, 'owner-required');
  }
  assert.equal(read(artifactAfter + '# other bytes\n', artifactAfter).decision, 'owner-required');
});

test('#896 changes required-check selection and remains a Tier 3 trust-root edit', () => {
  const result = evaluateCouncilPolicyShadow(input(896, [file(checks), file(testCheck, null)], {
    reports: [report(checks), report(testCheck)],
  }));
  assert.equal(result.legacyPathTier, 4);
  assert.equal(result.tier, 3);
  assert.equal(result.decision, 'owner-required');
});

test('#900 adds release-evaluation code and is assessed as Tier 2', () => {
  const payload = input(900, [file(release, null), file(releaseTest, null)], {
    reports: [report(release), report(releaseTest, 1)],
  });
  const result = evaluateCouncilPolicyShadow(payload);
  assert.equal(result.legacyPathTier, 2);
  assert.equal(result.tier, 2);
  assert.equal(result.decision, 'needs-evidence');
  assert.equal(result.authorizesMerge, false);
});

test('unknown diagnostics distinguish protected reachability, verified absence, and missing graph evidence', () => {
  const changed = 'src/queue-routing.mjs';
  const root = 'src/owner-authorization.mjs';
  const dependency = 'src/routing-entry.mjs';
  const payload = input(1, [file(changed)], {reports: [report(changed, 1)]});
  const graph = {headSha: head, baseSha: base, complete: true, roots: [root],
    imports: {[root]: [dependency], [dependency]: [changed], [changed]: []}};
  assert.equal(evaluateCouncilPolicyShadow({...payload, reachability: graph}).decision, 'owner-required');
  assert.equal(evaluateCouncilPolicyShadow(payload).decision, 'needs-evidence');
  assert.equal(evaluateCouncilPolicyShadow({...payload, reachability: {...graph, headSha: sha('f')}}).decision, 'needs-evidence');
  assert.equal(evaluateCouncilPolicyShadow({...payload, reachability: {...graph, imports: {[root]: [dependency]}}}).decision, 'needs-evidence');
  const apart = {...graph, imports: {...graph.imports, [dependency]: [root]}};
  const result = evaluateCouncilPolicyShadow({...payload, reachability: apart});
  assert.equal(result.tier, 2);
  assert.deepEqual(result.advisoryUnknownPaths, [changed]);
});

test('missing or ambiguous import paths cannot prove a changed file is disconnected', () => {
  const changed = 'src/queue-routing.mjs';
  const root = 'src/owner-authorization.mjs';
  const payload = input(1, [file(changed)], {reports: [report(changed, 1)]});
  const graphs = [
    {roots: [], imports: {}},
    {roots: [root], imports: {}},
    {roots: [root], imports: {[root]: null}},
    {roots: [''], imports: {'': []}},
    {roots: ['0'], imports: [[]]},
  ];
  for (const alias of ['./src/queue-routing.mjs', 'src//queue-routing.mjs', 'src/../src/queue-routing.mjs', 'src\\queue-routing.mjs']) {
    graphs.push({roots: [root], imports: {[root]: [alias], [alias]: []}});
  }
  for (const graph of graphs) {
    const reachability = {headSha: head, baseSha: base, complete: true, ...graph};
    const result = evaluateCouncilPolicyShadow({...payload, reachability});
    assert.equal(result.decision, 'needs-evidence', JSON.stringify(graph));
    assert.equal(result.reason, 'protected-reachability-unverified');
    assert.equal(result.authorizesMerge, false);
  }
});

test('confirmed flows stop any tier and partial AST evidence requires validation without asking the owner', () => {
  const changed = 'test/regression.test.mjs';
  const payload = input(2, [file(changed)], {reports: [report(changed, 1, [{kind: 'taint-flow'}])]});
  assert.equal(evaluateCouncilPolicyShadow(payload).decision, 'blocked');
  assert.equal(evaluateCouncilPolicyShadow({...payload, taint: {...payload.taint, complete: false}}).decision, 'needs-evidence');
  assert.equal(evaluateCouncilPolicyShadow({...payload, taint: null}).decision, 'needs-evidence');
});

test('hard-boundary effects, policy file edits and audit receipt removal require the owner', () => {
  const payload = input(3, [file('docs/notes.md')]);
  for (const effect of ['repo-visibility', 'billing', 'credential', 'destructive-ddl', 'audit-receipt-deletion', 'trust-root']) {
    assert.equal(evaluateCouncilPolicyShadow({...payload, effects: [effect]}).decision, 'owner-required');
  }
  assert.equal(evaluateCouncilPolicyShadow({...payload, effects: ['unknown-effect']}).decision, 'needs-evidence');
  for (const entry of [file('src/council-policy-boundary.mjs'), file('evidence/release-receipt.json', 'old', null),
    file('config/council-owner-signing-key.json')]) {
    assert.equal(evaluateCouncilPolicyShadow(input(3, [entry])).tier, 3);
  }
  const sql = input(3, [file('cloud/hatchable/migrations/099.sql', null)]);
  assert.equal(evaluateCouncilPolicyShadow(sql).decision, 'needs-evidence');
  assert.equal(evaluateCouncilPolicyShadow({...sql, effects: ['non-destructive-ddl']}).tier, 2);
  assert.equal(evaluateCouncilPolicyShadow({...sql, effects: ['non-destructive-ddl', 'destructive-ddl']}).tier, 3);
});

test('patch digest preserves verified file transitions across unrelated base refreshes only', () => {
  const entries = [file('docs/first.md'), file('docs/second.md')];
  const original = evaluateCouncilPolicyShadow(input(4, entries));
  const refreshed = evaluateCouncilPolicyShadow(input(4, [...entries].reverse(), {headSha: sha('c'), baseSha: sha('d')}));
  assert.equal(original.tier, 0);
  assert.match(original.patchDigest, /^[a-f0-9]{64}$/);
  assert.equal(original.patchDigest, refreshed.patchDigest);
  for (const first of [file('docs/first.md', 'refreshed-base\n'), file('docs/first.md', 'old\n', 'changed\n'),
    {...entries[0], newMode: '100755'}, file('docs/renamed.md')]) {
    assert.notEqual(original.patchDigest, evaluateCouncilPolicyShadow(input(4, [first, entries[1]])).patchDigest);
  }
  const payload = input(4, entries);
  assert.equal(evaluateCouncilPolicyShadow({...payload, inventory: {...payload.inventory, headSha: sha('f')}}).patchDigest, null);
  assert.equal(evaluateCouncilPolicyShadow(input(4, [entries[0], entries[0]])).patchDigest, null);
  assert.equal(evaluateCouncilPolicyShadow({...payload, pr: {...payload.pr, head: {sha: head, repo: {...repo, id: 2}}}}).patchDigest, null);
});
