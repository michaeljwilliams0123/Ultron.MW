import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  MAPPED_SDK_PRIMITIVES,
  SDK_CUTOVER_TARGETS,
  parseHatchableImports,
  scanHatchableRoot,
} from '../scripts/audit-hatchable-cutover-deps.mjs';

test('parseHatchableImports extracts aliased and multi-line imports', () => {
  const source = `
    import { api as sdkApi, db } from 'hatchable';
    import { config, webhooks } from "hatchable";
  `;
  assert.deepEqual(parseHatchableImports(source), ['api', 'config', 'db', 'webhooks']);
});

test('scanHatchableRoot flags unmapped hatchable SDK primitives', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hatchable-audit-neg-'));
  try {
    fs.mkdirSync(path.join(tmp, 'api/brain'), { recursive: true });
    fs.writeFileSync(
      path.join(tmp, 'api/brain/unmapped.js'),
      "import { db, undocumentedFeature } from 'hatchable';\nexport default function(req, res) { if (req.member?.handle !== 'owner') return res.status(403); }\n",
    );
    const report = scanHatchableRoot(tmp);
    assert.deepEqual(report.unmappedPrimitives, ['undocumentedFeature']);
    assert.deepEqual(report.memberAuthRoutes, ['api/brain/unmapped.js']);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('scanHatchableRoot maps all primitives, session gates, and RP_ID hosts cleanly on positive fixture', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hatchable-audit-pos-'));
  try {
    fs.mkdirSync(path.join(tmp, 'api/brain'), { recursive: true });
    fs.mkdirSync(path.join(tmp, 'lib'), { recursive: true });
    fs.mkdirSync(path.join(tmp, 'public'), { recursive: true });
    fs.writeFileSync(
      path.join(tmp, 'api/brain/session.js'),
      "import { db, config } from 'hatchable';\nexport default function(req, res) { return req.member?.handle; }\n",
    );
    fs.writeFileSync(
      path.join(tmp, 'lib/webauthn-owner.js'),
      "const RP_ID = 'ultron-mw-cloud.hatchable.site';\n",
    );
    fs.writeFileSync(
      path.join(tmp, 'public/agent-guide.html'),
      '<link rel="canonical" href="https://ultron-mw-cloud.hatchable.site/agent-guide.html">\n',
    );
    const report = scanHatchableRoot(tmp);
    assert.deepEqual(report.unmappedPrimitives, []);
    assert.equal(report.sdkImportFileCount, 1);
    assert.deepEqual(report.memberAuthRoutes, ['api/brain/session.js']);
    assert.equal(report.hostReferenceCount, 2);
    assert.equal(report.hostReferences.find((r) => r.path === 'lib/webauthn-owner.js')?.hasRpIdContext, true);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('every mapped SDK primitive has a documented Cloudflare cutover target', () => {
  for (const primitive of MAPPED_SDK_PRIMITIVES) {
    assert.ok(
      typeof SDK_CUTOVER_TARGETS[primitive] === 'string' && SDK_CUTOVER_TARGETS[primitive].length > 0,
      `Missing cutover target for ${primitive}`,
    );
  }
});

test('repository cloud/hatchable tree has zero unmapped hatchable SDK primitives', (t) => {
  const hatchableDir = path.resolve('cloud/hatchable');
  if (!fs.existsSync(path.join(hatchableDir, 'api'))) {
    t.skip('cloud/hatchable not present in isolated sandbox');
    return;
  }
  const report = scanHatchableRoot(hatchableDir);
  assert.deepEqual(report.unmappedPrimitives, []);
  assert.ok(report.sdkImportFileCount >= 71, `Expected >= 71 SDK import files, got ${report.sdkImportFileCount}`);
  assert.ok(report.memberAuthRouteCount >= 38, `Expected >= 38 member auth routes, got ${report.memberAuthRouteCount}`);
  assert.ok(report.hostReferenceCount >= 20, `Expected >= 20 host references, got ${report.hostReferenceCount}`);
});

test('CLI emits JSON for a valid tree and rejects a nonexistent root', async () => {
  const { spawnSync } = await import('node:child_process');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hatchable-cli-'));
  try {
    fs.mkdirSync(path.join(tmp, 'api'));
    fs.writeFileSync(path.join(tmp, 'api', 'fixture.js'), "import { db } from 'hatchable';\n");
    const cli = path.resolve('scripts/audit-hatchable-cutover-deps.mjs');
    const valid = spawnSync(process.execPath, [cli, tmp], { encoding: 'utf8' });
    assert.equal(valid.status, 0, valid.stderr);
    assert.equal(JSON.parse(valid.stdout).primitiveCounts.db, 1);
    const missing = spawnSync(process.execPath, [cli, path.join(tmp, 'missing')], { encoding: 'utf8' });
    assert.notEqual(missing.status, 0);
    assert.throws(() => scanHatchableRoot(path.join(tmp, 'missing')));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
