import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyNewFilePurity, isBaselineUnchangedUnknown, buildUnknownDeltaMap } from '../src/council-finding-delta.mjs';

const BASE = '9145e380ab3552460d6f07d8ba51b50c4f1b06cd';
const HEAD = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';

test('classifies pure offline new module with allowlisted stdlib imports and zero sinks', () => {
  const res = classifyNewFilePurity({
    filename: 'scripts/pure-helper.mjs',
    baseSource: null,
    headSource: "import { createHash } from 'node:crypto';\nexport const digest = (x) => createHash('sha256').update(x).digest('hex');\n",
  });
  assert.equal(res.schema, 'ultron.council-new-file-purity.v1');
  assert.equal(res.classification, 'pure-offline');
  assert.equal(res.authorizesMerge, false);
  assert.deepEqual(res.impureReasons, []);
  assert.equal(res.sinkCount, 0);
  assert.match(res.headBlobDigest, /^[a-f0-9]{64}$/);
});

test('marks capability-bearing new files importing child_process, fs, or calling fetch/eval/Function/dynamic import', () => {
  const cases = [
    ["import { execFileSync } from 'node:child_process';", 'non-allowlisted-import:node:child_process'],
    ["import fs from 'node:fs';", 'non-allowlisted-import:node:fs'],
    ["export const load = (p) => import(p);", 'dynamic-import'],
    ["export const go = (u) => fetch(u);", 'global-capability:fetch'],
    ["export const run = (s) => eval(s);", 'global-capability:eval'],
    ["export const fn = (s) => new Function(s);", 'global-capability:Function'],
    ["export const env = () => process.env.SECRET;", 'global-capability:process'],
  ];
  for (const [src, reason] of cases) {
    const res = classifyNewFilePurity({
      filename: 'scripts/cap-helper.mjs',
      baseSource: null,
      headSource: src,
    });
    assert.equal(res.classification, 'capability-bearing', src);
    assert.equal(res.authorizesMerge, false);
    assert.ok(res.impureReasons.includes(reason), `expected ${reason} in ${JSON.stringify(res.impureReasons)}`);
  }
});

test('does not reclassify modified existing files, unparseable code, or invalid paths', () => {
  const existing = classifyNewFilePurity({
    filename: 'src/existing.mjs',
    baseSource: 'export const x = 1;',
    headSource: 'export const x = 2;',
  });
  assert.equal(existing.classification, 'not-new-file');
  assert.equal(existing.authorizesMerge, false);

  const bad = classifyNewFilePurity({
    filename: 'scripts/broken.mjs',
    baseSource: null,
    headSource: 'export const = ;',
  });
  assert.equal(bad.classification, 'unparseable');
  assert.equal(bad.authorizesMerge, false);

  const big = classifyNewFilePurity({
    filename: 'scripts/big.mjs',
    baseSource: null,
    headSource: 'a'.repeat(65000),
  });
  assert.equal(big.classification, 'oversized');
  assert.equal(big.authorizesMerge, false);

  assert.throws(() => classifyNewFilePurity({
    filename: '../escape.mjs',
    baseSource: null,
    headSource: 'export const x = 1;',
  }), /finding-delta-target-invalid/);
});

test('pure-offline diagnostic classification never bypasses isBaselineUnchangedUnknown', () => {
  const deltaMap = buildUnknownDeltaMap([{
    schema: 'ultron.council-finding-delta.v1',
    baseSha: BASE,
    sourceSha: HEAD,
    filename: 'scripts/pure-helper.mjs',
    baseBlobDigest: null,
    headBlobDigest: 'b'.repeat(64),
    complete: false,
    unchanged: [],
    added: ['c'.repeat(64)],
    resolved: [],
    headSinkCount: 0,
    authorizesMerge: false,
  }]);
  const allowed = isBaselineUnchangedUnknown(
    { file: 'scripts/pure-helper.mjs', status: 'unknown', unknownCount: 1, findings: [] },
    deltaMap,
    BASE,
    HEAD,
  );
  assert.equal(allowed, false);
});
