import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {readCanonicalReleaseProof,readReleaseProofForWorkflow} from '../cloudflare/edge-shield/src/release-readback.ts';
import {dispatchReleaseAuthorization} from '../cloudflare/edge-shield/src/release-authorization.ts';
const origin='https://ultron-mw-cloud.hatchable.site',secret='x'.repeat(40),sourceSha='a'.repeat(40);
for (const status of [301,302,303,307,308]) {
 test(`signed GET rejects ${status} without following`,async()=>{
  let calls=0;
  await assert.rejects(readCanonicalReleaseProof({origin,secret,fetchImpl:async(url,init)=>{calls++;assert.equal(init.redirect,'manual');return new Response(null,{status,headers:{location:'https://other.invalid'}})}}),/canonical-proof-unavailable/);
  assert.equal(calls,1);
 });
 test(`signed POST rejects ${status} without following`,async()=>{
  let calls=0;
  await assert.rejects(dispatchReleaseAuthorization({origin,secret,sourceSha,fetchImpl:async(url,init)=>{calls++;assert.equal(init.redirect,'manual');return new Response(null,{status,headers:{location:'https://other.invalid'}})}}),new RegExp('authorization-wakeup-http-'+status));
  assert.equal(calls,1);
 });
}
for(const status of [401,403,429]) test(`GET preserves hold ${status}`,async()=>{
 const got=await readReleaseProofForWorkflow({origin,secret,fetchImpl:async()=>new Response(null,{status})});assert.equal(got.status,'held');assert.equal(got.httpStatus,status);
});
test('origin-lock probes cannot follow redirects and reject 3xx before accepting evidence',()=>{
 const source=readFileSync(new URL('../cloudflare/edge-shield/src/workflows/release-proof.ts',import.meta.url),'utf8');
 assert.doesNotMatch(source,/redirect:\s*["']error["']/);
 assert.match(source,/bare\.status >= 300 && bare\.status < 400/);
 assert.match(source,/locked\.status >= 300 && locked\.status < 400/);
});
