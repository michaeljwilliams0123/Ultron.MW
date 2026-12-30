/**
 * Pure, non-blocking shadow telemetry reporter for Issue #668.
 * Evaluates a PR's raw Git change inventory via evaluateCouncilPolicyShadow
 * and writes a diagnostic Markdown + JSON summary without spawning subprocesses
 * or modifying merge gates.
 */
import {readFileSync, appendFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {evaluateCouncilPolicyShadow} from '../src/council-policy-boundary.mjs';
import {ULTRON_REPOSITORY, ULTRON_REPOSITORY_ID} from '../src/github-principal-policy.mjs';

export function parseGitRawDiff(rawOutput) {
  const lines = String(rawOutput || '').split(/\r?\n/).filter(Boolean);
  return lines.map((line) => {
    const tab = line.indexOf('\t');
    if (tab === -1) throw new Error('Malformed raw git diff line');
    const meta = line.slice(1, tab).trim().split(/\s+/);
    const paths = line.slice(tab + 1).split('\t');
    if (meta.length < 5 || paths.length === 0) throw new Error('Incomplete raw git diff entry');
    const [oldMode, newMode, oldSha, newSha] = meta;
    return {
      path: paths[paths.length - 1],
      oldMode,
      newMode,
      oldSha,
      newSha
    };
  });
}

export function buildShadowInputFromRawDiff({prNumber, baseSha, headSha, rawDiff}) {
  if (!prNumber || !baseSha || !headSha) return {};
  const entries = parseGitRawDiff(rawDiff);
  const repo = {id: ULTRON_REPOSITORY_ID, full_name: ULTRON_REPOSITORY};
  return {
    pr: {
      number: Number(prNumber),
      base: {ref: 'main', sha: baseSha, repo},
      head: {sha: headSha, repo}
    },
    inventory: {
      prNumber: Number(prNumber),
      baseSha,
      headSha,
      complete: true,
      entries
    },
    effects: []
  };
}

export function buildShadowTelemetryReport(input = {}) {
  const evaluation = evaluateCouncilPolicyShadow(input);
  return Object.freeze({
    ...evaluation,
    nonBlocking: true,
    legacyGateAction: 'unchanged (ultron/council-7of7 required)',
    shadowTierDivergesFromLegacy:
      evaluation.tier !== null &&
      evaluation.legacyPathTier !== null &&
      evaluation.tier !== evaluation.legacyPathTier
  });
}

export function formatShadowTelemetryMarkdown(report) {
  const lines = [
    '### Council Policy Shadow Telemetry (`#668`, non-blocking)',
    '',
    '| Field | Value |',
    '| :--- | :--- |',
    `| Schema | \`${report.schema}\` |`,
    `| Mode | \`${report.mode}\` (\`authorizesMerge: ${report.authorizesMerge}\`, \`nonBlocking: ${report.nonBlocking}\`) |`,
    `| PR | \`#${report.prNumber ?? 'unknown'}\` |`,
    `| Base / Head | \`${(report.baseSha || '').slice(0, 8)}\` / \`${(report.headSha || '').slice(0, 8)}\` |`,
    `| Legacy Path Tier | \`${report.legacyPathTier ?? 'n/a'}\` |`,
    `| Shadow Tier | \`${report.tier ?? 'n/a'}\` |`,
    `| Shadow Decision | \`${report.decision}\` (\`${report.reason}\`) |`,
    `| Tier Divergence | \`${report.shadowTierDivergesFromLegacy}\` |`,
    `| Patch Digest | \`${report.patchDigest ? report.patchDigest.slice(0, 16) + '...' : 'n/a'}\` |`,
    `| Legacy Gate | ${report.legacyGateAction} |`
  ];
  return lines.join('\n') + '\n';
}

function main() {
  const args = process.argv.slice(2);
  let input;
  const inputIdx = args.indexOf('--input');
  const diffIdx = args.indexOf('--diff-file');
  if (inputIdx !== -1 && args[inputIdx + 1]) {
    input = JSON.parse(readFileSync(args[inputIdx + 1], 'utf8'));
  } else {
    let rawDiff = '';
    if (diffIdx !== -1 && args[diffIdx + 1]) {
      rawDiff = readFileSync(args[diffIdx + 1], 'utf8');
    } else if (!process.stdin.isTTY) {
      rawDiff = readFileSync(0, 'utf8');
    }
    input = buildShadowInputFromRawDiff({
      prNumber: process.env.PR_NUMBER,
      baseSha: process.env.BASE_SHA,
      headSha: process.env.HEAD_SHA,
      rawDiff
    });
  }
  const report = buildShadowTelemetryReport(input);
  const md = formatShadowTelemetryMarkdown(report);
  process.stdout.write(JSON.stringify(report) + '\n');
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, md, 'utf8');
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  main();
}
