import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
const {outputFiles}=await build({entryPoints:[fileURLToPath(new URL('../src/native-release-readback.ts',import.meta.url))],bundle:true,platform:'node',format:'esm',write:false,external:['pg']});
const {nativeReleaseTag,observeNativeRelease}=await import('data:text/javascript;base64,'+Buffer.from(outputFiles[0].contents).toString('base64'));
const sha='1'.repeat(40);
const version='12345678-abcd-4321-abcd-123456789012';
const digest='sha256:'+'a'.repeat(64);
const main=async()=>({ok:true,mainSha:sha});
const row={id:'20',source_sha:sha,artifact_digest:digest,created_at:new Date().toISOString()};
test('verifies only the executing Worker version, source, artifact, and Neon receipt',async()=>{
 const tag=await nativeReleaseTag(sha,digest);
 const env={EDGE_VERSION:{id:version,tag,timestamp:row.created_at},NEON_ARCHIVE:{connectionString:'fixture'}};
 const result=await observeNativeRelease(env,sha,main,async(db,target)=>{
   assert.equal(db,'fixture');assert.equal(target,'cf-edge-shield-'+version);return row;
 });
 assert.equal(result.reason,'exact-cloudflare-neon-release');
 assert.equal(result.status,'verified');
 assert.equal(result.version,version);
 assert.equal(result.tag,tag);
});
test('distinguishes stale receipts, superseded events, absent rows, and database failure',async()=>{
 const tag=await nativeReleaseTag(sha,digest);
 const env={EDGE_VERSION:{id:version,tag,timestamp:row.created_at},NEON_ARCHIVE:{connectionString:'fixture'}};
 const stale=await observeNativeRelease(env,sha,main,async()=>({...row,source_sha:'2'.repeat(40)}));
 assert.equal(stale.reason,'receipt-source-mismatch');
 assert.equal((await observeNativeRelease({...env,EDGE_VERSION:{...env.EDGE_VERSION,tag:'unmatched'}},sha,main,async()=>row)).reason,'release-version-tag-mismatch');
 assert.equal((await observeNativeRelease(env,'2'.repeat(40),main,()=>assert.fail())).status,'superseded-event');
 assert.equal((await observeNativeRelease(env,sha,main,async()=>undefined)).reason,'matching-deployment-receipt-missing');
 assert.equal((await observeNativeRelease(env,sha,main,async()=>{throw Error('private')})).reason,'neon-readback-unavailable');
});
