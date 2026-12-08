import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  REVIEWED_MINT_CONSUMERS,
  UNUSED_APP_PERMISSIONS,
  auditCoordinatorAppPermissions,
  validateMintCallBlock,
} from '../scripts/audit-coordinator-app-permissions.mjs';

test('repository has zero unscoped or uninventoried /access_tokens mint paths', () => {
  const report = auditCoordinatorAppPermissions();
  assert.equal(report.ok, true, JSON.stringify(report.findings));
  assert.equal(report.inventoriedCount, Object.keys(REVIEWED_MINT_CONSUMERS).length);
});

test('#527 branch canary and installation proof remain strictly repository- and permission-scoped', () => {
  const canary = REVIEWED_MINT_CONSUMERS['cloud/hatchable/lib/github-branch-canary.js'];
  assert.equal(canary.repoScope, 'repository_ids');
  assert.deepEqual(canary.permissions, ['contents:write', 'metadata:read']);
  const proof = REVIEWED_MINT_CONSUMERS['cloud/hatchable/lib/github-app-installation-proof.js'];
  assert.deepEqual(proof.permissions, ['metadata:read']);
});

test('unused broad permissions are excluded from active consumer inventory', () => {
  const used = new Set(Object.values(REVIEWED_MINT_CONSUMERS).flatMap((entry) => entry.permissions));
  for (const unused of UNUSED_APP_PERMISSIONS) {
    assert.equal(used.has(unused), false, `Unexpected active consumer for ${unused}`);
  }
});

test('validateMintCallBlock fails closed on unscoped mint payloads', () => {
  assert.equal(validateMintCallBlock("/access_tokens', { method: 'POST' }").ok, false);
  assert.equal(
    validateMintCallBlock("/access_tokens', { body: JSON.stringify({ permissions: { metadata: 'read' } }) }").ok,
    false,
  );
  assert.equal(
    validateMintCallBlock("/access_tokens', { body: JSON.stringify({ repository_ids: [1424939667] }) }").ok,
    false,
  );
  assert.equal(
    validateMintCallBlock(
      "/access_tokens', { body: JSON.stringify({ repository_ids: [1424939667], permissions: { metadata: 'read' } }) }",
    ).ok,
    true,
  );
});
