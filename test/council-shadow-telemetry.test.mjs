import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {
  buildShadowInputFromRawDiff,
  buildShadowTelemetryReport,
  formatShadowTelemetryMarkdown,
  parseGitRawDiff
} from '../scripts/report-council-shadow-telemetry.mjs';
import {ULTRON_REPOSITORY, ULTRON_REPOSITORY_ID} from '../src/github-principal-policy.mjs';

const BASE = 'a'.repeat(40);
const HEAD = 'b'.repeat(40);
const REPO = {id: ULTRON_REPOSITORY_ID, full_name: ULTRON_REPOSITORY};

test('reporter does not import child_process or spawn subprocesses', () => {
  const src = readFileSync(new URL('../scripts/report-council-shadow-telemetry.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /child_process|\b(?:execFileSync|execSync|spawn|spawnSync)\b/);
});

test('parseGitRawDiff emits the exact 5-key inventory record shape', () => {
  const raw = `:100644 100644 ${'1'.repeat(40)} ${'2'.repeat(40)} M\tsrc/council-policy-boundary.mjs\n`;
  const entries = parseGitRawDiff(raw);
  assert.equal(entries.length, 1);
  assert.deepEqual(Object.keys(entries[0]).sort(), ['newMode', 'newSha', 'oldMode', 'oldSha', 'path']);
  assert.equal(entries[0].path, 'src/council-policy-boundary.mjs');
});

test('buildShadowInputFromRawDiff constructs canonical input or fails closed', () => {
  assert.deepEqual(buildShadowInputFromRawDiff({}), {});
  const raw = `:100644 100644 ${'1'.repeat(40)} ${'2'.repeat(40)} M\tdocs/readme.md\n`;
  const input = buildShadowInputFromRawDiff({prNumber: 924, baseSha: BASE, headSha: HEAD, rawDiff: raw});
  assert.equal(input.pr.number, 924);
  assert.equal(input.inventory.complete, true);
  assert.equal(input.inventory.entries.length, 1);
  assert.equal(input.inventory.entries[0].path, 'docs/readme.md');
});

test('missing or incomplete input fails closed to needs-evidence and remains non-blocking', () => {
  const report = buildShadowTelemetryReport({});
  assert.equal(report.schema, 'ultron.council-policy-shadow.v1');
  assert.equal(report.mode, 'shadow');
  assert.equal(report.authorizesMerge, false);
  assert.equal(report.nonBlocking, true);
  assert.equal(report.decision, 'needs-evidence');
  assert.equal(report.reason, 'inventory-unverified');
});

test('hard-boundary trust-root edit reports Tier 3 owner-required with zero false negatives', () => {
  const report = buildShadowTelemetryReport({
    pr: {number: 999, base: {ref: 'main', sha: BASE, repo: REPO}, head: {sha: HEAD, repo: REPO}},
    inventory: {
      prNumber: 999,
      baseSha: BASE,
      headSha: HEAD,
      complete: true,
      entries: [
        {
          path: 'src/council-trusted-gate.mjs',
          oldMode: '100644',
          newMode: '100644',
          oldSha: '1'.repeat(40),
          newSha: '2'.repeat(40)
        }
      ]
    },
    effects: []
  });
  assert.equal(report.tier, 3);
  assert.equal(report.decision, 'owner-required');
  assert.equal(report.reason, 'hard-boundary');
  assert.equal(report.authorizesMerge, false);
  assert.equal(report.nonBlocking, true);
});

test('formatShadowTelemetryMarkdown emits readable non-blocking summary table', () => {
  const report = buildShadowTelemetryReport({});
  const md = formatShadowTelemetryMarkdown(report);
  assert.match(md, /Council Policy Shadow Telemetry/);
  assert.match(md, /nonBlocking: true/);
  assert.match(md, /authorizesMerge: false/);
  assert.match(md, /needs-evidence/);
});
