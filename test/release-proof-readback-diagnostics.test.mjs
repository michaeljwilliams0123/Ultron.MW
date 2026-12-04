import test from 'node:test';
import assert from 'node:assert/strict';
import {classifyManifestDiagnostic, readCanonicalReleaseProof} from '../cloud/hatchable/lib/release-proof-readback.js';

const sha = 'a'.repeat(40);

test('classifyManifestDiagnostic distinguishes not-attempted, unavailable, mismatch, and matched', () => {
 assert.deepEqual(
  classifyManifestDiagnostic({deploymentRow: null, liveManifest: null, receiptLookupState: 'missing'}),
  {manifestStatus: 'not-attempted', manifestReason: 'no-signed-deployment-receipt', deploymentState: 'not-attempted'}
 );
 assert.deepEqual(
  classifyManifestDiagnostic({deploymentRow: null, liveManifest: null, receiptLookupState: 'unavailable'}),
  {manifestStatus: 'unavailable', manifestReason: 'receipt-lookup-unavailable', deploymentState: 'unavailable'}
 );
 assert.deepEqual(
  classifyManifestDiagnostic({
   deploymentRow: {id: 1},
   liveManifest: {verified: false, state: 'manifest-drift-detected', reason: 'artifact-digest-mismatch'},
   receiptLookupState: 'verified'
  }),
  {manifestStatus: 'mismatch', manifestReason: 'artifact-digest-mismatch', deploymentState: 'manifest-drift-detected'}
 );
 assert.deepEqual(
  classifyManifestDiagnostic({
   deploymentRow: {id: 1},
   liveManifest: {verified: true, state: 'verified', reason: 'matched'},
   receiptLookupState: 'verified'
  }),
  {manifestStatus: 'matched', manifestReason: 'matched', deploymentState: 'verified'}
 );
});

function makeApi() {
 return {
  async call(_name, args) {
   const ep = String(args?.endpoint || '');
   if (ep.includes('/branches/main')) return {commit: {sha}};
   if (ep.includes('/actions/runs')) return {workflow_runs: []};
   if (ep.includes('/commits/') && ep.includes('/pulls')) return [];
   if (ep.includes('/check-runs')) return {check_runs: []};
   return {};
  }
 };
}

test('readCanonicalReleaseProof distinguishes missing receipt from database lookup failures', async () => {
 const emptyDb = {async query() {return {rows: []};}};
 const missing = await readCanonicalReleaseProof({db: emptyDb, config: {get: async () => ''}, api: makeApi()});
 assert.equal(missing.verified, false);
 assert.equal(missing.driftDetails.receiptLookupState, 'missing');
 assert.equal(missing.driftDetails.receiptLookupErrors, null);
 assert.equal(missing.driftDetails.manifestStatus, 'not-attempted');
 assert.equal(missing.driftDetails.manifestReason, 'no-signed-deployment-receipt');
 assert.equal(missing.observation.deploymentState, 'not-attempted');

 const failingDb = {
  async query(sql) {
   if (String(sql).includes('brain_deployment_release_receipts')) {
    throw Error('connection refused');
   }
   return {rows: []};
  }
 };
 const failed = await readCanonicalReleaseProof({db: failingDb, config: {get: async () => ''}, api: makeApi()});
 assert.equal(failed.verified, false);
 assert.equal(failed.driftDetails.receiptLookupState, 'unavailable');
 assert.equal(failed.driftDetails.receiptLookupErrors.length, 2);
 assert.equal(failed.driftDetails.manifestStatus, 'unavailable');
 assert.equal(failed.driftDetails.manifestReason, 'receipt-lookup-unavailable');
 assert.equal(failed.observation.deploymentState, 'unavailable');
});
