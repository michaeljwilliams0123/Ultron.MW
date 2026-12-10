import test from 'node:test';
import assert from 'node:assert/strict';
import {createVerify} from 'node:crypto';
import handler,{access,methods,runPublicCryptoSelftest}
 from '../cloud/hatchable/api/brain/crypto-verify-selftest.js';
function mock(){
 return {statusCode:200,headers:{},body:null,
  setHeader(k,v){this.headers[k]=v;return this},
  status(code){this.statusCode=code;return this},
  json(body){this.body=body;return this}};
}
const algorithms=['sha256','RSA-SHA256'];
const families=[['sha256','EC-P256'],['sha256','RSA-2048'],['RSA-SHA256','RSA-2048']];
const encodings=['base64-string','buffer','uint8array'];
const unsupported=['SHA256','SHA-256','ecdsa-sha256','ECDSA-SHA256','ES256'];
function checkMatrix(results){
 assert.equal(results.length,18);
 assert.equal(new Set(results.map(r=>[r.algorithm,r.keyType,r.case,r.expectedVerified].join(':'))).size,18);
 for(const [algorithm,keyType] of families)for(const type of encodings)for(const expected of [true,false]){
  const row=results.find(x=>x.algorithm===algorithm&&x.keyType===keyType&&x.case===type&&x.expectedVerified===expected);
  assert.ok(row,algorithm+':'+type+':'+expected);
  assert.equal(row.verified,expected);
  assert.equal(row.passed,true);
  assert.equal(row.stage,'done');
  assert.equal(row.keyType,keyType);
  assert.equal(row.errorMessage,undefined);
 }
}
test('owner-only self-test reports actual required verification, not unsupported aliases',async()=>{
 assert.equal(access,'admin');assert.deepEqual(methods,['GET']);
 const anonymous=mock();
 await handler({member:{handle:'other'},method:'GET'},anonymous);
 assert.equal(anonymous.statusCode,403);
 assert.equal(anonymous.body.reason,'owner-identity-required');
 const wrongMethod=mock();
 await handler({member:{handle:'michaeljwilliams0123'},method:'POST'},wrongMethod);
 assert.equal(wrongMethod.statusCode,405);
 const owner=mock();
 await handler({member:{handle:'michaeljwilliams0123'},method:'GET'},owner);
 assert.equal(owner.statusCode,200);
 assert.equal(owner.body.ok,true);
 assert.deepEqual(owner.body.excludedAlgorithms,unsupported);
 checkMatrix(owner.body.results);
 assert.equal(owner.headers['Cache-Control'],'private, no-store');
 assert.equal(JSON.stringify(owner.body).includes('PRIVATE KEY'),false);
});
test('restricted bridge receives only supported identifiers and real signatures',()=>{
 const calls=[];
 const results=runPublicCryptoSelftest({createVerifier(algorithm){
  calls.push(algorithm);
  if(!algorithms.includes(algorithm))throw Error('unsupported algorithm '+algorithm);
  return createVerify(algorithm);
 }});
 checkMatrix(results);
 assert.equal(calls.length,18);
 assert.equal(calls.filter(x=>x==='sha256').length,12);
 assert.equal(calls.filter(x=>x==='RSA-SHA256').length,6);
});
test('required verifier failure cannot masquerade as a passing negative test',()=>{
 const results=runPublicCryptoSelftest({createVerifier(){throw Error('bridge unavailable')}});
 assert.equal(results.length,18);
 assert.ok(results.every(x=>x.passed===false&&x.stage==='create'));
 assert.ok(results.every(x=>x.verified===false));
});
test('a verifier accepting tampered messages fails negative probes',()=>{
 const results=runPublicCryptoSelftest({createVerifier(){return {
  update(){},end(){},verify(){return true}
 }}});
 assert.equal(results.filter(x=>x.passed).length,9);
 assert.ok(results.filter(x=>!x.expectedVerified).every(x=>x.passed===false));
});

test('non-boolean bridge responses never qualify as successful verification or denial',()=>{
 for(const response of [undefined,null,0,1,'false','true',{}]){
  const results=runPublicCryptoSelftest({createVerifier(){return {
   update(){},end(){},verify(){return response}
  }}});
  assert.equal(results.length,18);
  assert.ok(results.every(row=>row.passed===false));
 }
});
test('verify-stage exceptions are failures even for expected denials',()=>{
 const results=runPublicCryptoSelftest({createVerifier(){return {
  update(){},end(){},verify(){throw Error('verification unavailable')}
 }}});
 assert.equal(results.length,18);
 assert.ok(results.every(row=>row.passed===false&&row.stage==='verify'));
});
test('missing member identity is denied without diagnostic results',async()=>{
 const response=mock();
 await handler({method:'GET'},response);
 assert.equal(response.statusCode,403);
 assert.equal(response.headers['Cache-Control'],'private, no-store');
 assert.equal(response.body.results,undefined);
});
