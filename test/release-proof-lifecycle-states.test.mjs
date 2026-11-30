import test from 'node:test';
import assert from 'node:assert/strict';
import {buildReleaseProof, classifyReleaseLifecycle} from '../cloud/hatchable/lib/release-proof.js';

const mainSha = 'e'.repeat(40);
const headSha = 'a'.repeat(40);
const digest = 'sha256:' + 'b'.repeat(64);
const ci = {verified: true, status: 'verified', headSha: mainSha, workflowId: 388875616, runId: 46479810096};
const sourcePr = {
 number: 623,
 state: 'closed',
 draft: false,
 merged_at: '2026-11-30T18:01:50Z',
 merge_commit_sha: mainSha,
 head: {sha: headSha, repo: {id: 1424939667, full_name: 'michaeljwilliams0123/Ultron.MW'}},
 base: {ref: 'main', repo: {id: 1424939667, full_name: 'michaeljwilliams0123/Ultron.MW'}},
};
const mergeOnlyCheck = {
 id: 142036868033,
 name: 'ultron/council-7of7',
 head_sha: headSha,
 status: 'completed',
 conclusion: 'success',
 app: {id: 5765239, slug: 'ultron-council-gate'},
 output: {title: 'Merge-only owner authorization', summary: '**PR:** #623\n**Head:** ' + headSha},
};
const strictCheck = {
 id: 142036868034,
 name: 'ultron/council-7of7',
 head_sha: headSha,
 status: 'completed',
 conclusion: 'success',
 app: {id: 5765239, slug: 'ultron-council-gate'},
 output: {
  title: '7/7 Council roles and model reviews on exact head',
  summary: '**PR:** #623\n**Head:** ' + headSha + '\n**Decision:** accepted\n**Role approvals:** 7/7\n**Held roles:** none\n**Model hold/unavailable:** none\n**Security-sensitive paths:** none',
 },
};
const deployment = {target: 'hatchable-v179', sourceSha: mainSha, artifactDigest: digest, receiptId: 'rcpt-179', independentReadback: true};

test('merge-only authorization and deployed parity remain distinct from owner and autonomous release', async () => {
 const proof = await buildReleaseProof({commitSha: mainSha, ci, councilCheck: mergeOnlyCheck, sourcePr, deployment});
 assert.equal(proof.status, 'unverified-drift');
 assert.equal(proof.verified, false);
 assert.equal(proof.lifecycle.authorizedSourceMerge, true);
 assert.equal(proof.lifecycle.verifiedDeployedSourceParity, true);
 assert.equal(proof.lifecycle.ownerAuthorizedProductionRelease, false);
 assert.equal(proof.lifecycle.autonomousProductionAcceptance, false);
});

test('strict 7/7 and deployment satisfy owner release while autonomous acceptance requires claim verification', async () => {
 const ownerOnly = await buildReleaseProof({commitSha: mainSha, ci, councilCheck: strictCheck, sourcePr, deployment});
 assert.equal(ownerOnly.status, 'verified');
 assert.equal(ownerOnly.lifecycle.ownerAuthorizedProductionRelease, true);
 assert.equal(ownerOnly.lifecycle.autonomousProductionAcceptance, false);

 const auto = await buildReleaseProof({commitSha: mainSha, ci, councilCheck: strictCheck, sourcePr, deployment, autonomousClaimVerified: true});
 assert.equal(auto.lifecycle.autonomousProductionAcceptance, true);
});

test('owner exception never satisfies autonomousProductionAcceptance', () => {
 const lifecycle = classifyReleaseLifecycle({
  ciValid: true,
  councilValid: true,
  council: {mode: 'owner-exception', ownerExceptionUsed: true},
  mergeGateValid: true,
  deploymentValid: true,
  autonomousClaimVerified: true,
 });
 assert.equal(lifecycle.ownerAuthorizedProductionRelease, true);
 assert.equal(lifecycle.autonomousProductionAcceptance, false);
});
