// Owner-only runtime probe using disposable public test vectors.
// No owner credentials, user-controlled algorithms, or mutable operations.
import {createVerify} from 'node:crypto';
export const access='admin';
export const methods=['GET'];
const OWNER='michaeljwilliams0123';
// These five labels returned unsupported-algorithm on the v191 host bridge.
// They are intentionally not passed to createVerify; protocol labels are unchanged.
const EXCLUDED_ALGORITHMS=Object.freeze(['SHA256','SHA-256','ecdsa-sha256','ECDSA-SHA256','ES256']);
const VECTORS=Object.freeze([
 {
  algorithm:'sha256',keyType:'EC-P256',
  message:'ultron-hatchable-crypto-bridge-public-selftest-v1',
  publicKey:"-----BEGIN PUBLIC KEY-----\nMFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEBKVZE+Q0wDdKArd+GjGBinsNyeX1\n85JKjR9e6O8EH50yLL2E7zQ4MwrgnzGVNO6B2LBNGMbV/85XJS5118FOng==\n-----END PUBLIC KEY-----",
  signatureB64:"MEUCIHXU/PJRs8fWylTzCOoAaL966XKlsyzaZ98iYwKxlEwDAiEAyrwOnWhAFSbFsBO7yaTApssuxJOhrIhdDF9VY165oOU=",
  // Match the owner grant verifier: update + verify, no stream end.
  end:false
 },
 {
  algorithm:'RSA-SHA256',keyType:'RSA-2048',
  message:'ultron-hatchable-rsa-bridge-public-selftest-v1',
  publicKey:"-----BEGIN PUBLIC KEY-----\nMIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAxbswlHPsU0Hs/OZ5nRME\nrSR5BgvnPlZx5DhswZXLnQNF/xmrPcaHbLgheaHPd9Oa9xZnkMW/Ogu5H1SVLAk5\nc3WO0bQZvoZKleDPepO3nBs2Cmj/x6yKLmfe/8Z6BM1Y7w5t8y4bXXirCmESIoWB\n5MOm3R8mMk+rh9UC0YX7TjO+9N0Dw8nkK3m7vZvY/Iz76eOvr/4vDID5uHhqr29y\nSzwBWVGTNgvJNBVQbfHpTYjU5gLjlOF4+vIqI1y5rd4sUIOqPTyMZAits2VJz/Y+\nZV9gVqCrV0lSY3M5C5FgW+03UQl6cayUBdzD/xMdTFCsqXH4+mSnfnOOvAS0XCCU\nawIDAQAB\n-----END PUBLIC KEY-----\n",
  signatureB64:"dSd7uzkDQyEnSx37+Hb0CtumHIeAMLOlgmi5Wo61/uBCALxhsquwSBV9U04ScxSqJWuhCxyYi9j+u3GW49ZEmi2z/yIC/V9/FcYToWHhg7d5YB9eE1mC5iLthZhafEPkS3CK0HKSI8KYefgYQSm/nqEKZAkjkIHU4wt8u5WQdVj1rFpYtRM9Y5tUchetNj2VRmL/MQCAPO3KsdZpkbaxCZrltP9j3DWJVBEFywksllLZ0+RIvzCP8M+9Uuvcl0ihGpJKf9pv06wEC7n24R4/5WBfS1yybCPz/PJhKwoqFH98K430CurwBPnVS0IPeKg709ytJIoFFZTt8DXvoIQ69A==",
  // Match the existing OIDC verifier sequence, including its stream end call.
  end:true
 }
]);
function probe(vector,type,expectedVerified,createVerifier){
 const {algorithm,keyType,message,publicKey,signatureB64}=vector;
 const result={case:type,algorithm,keyType,expectedVerified,stage:'create',verified:false,passed:false};
 try{
  const verifier=createVerifier(algorithm);
  result.stage='update';
  verifier.update(expectedVerified?message:message+'-tampered','utf8');
  if(vector.end){
   result.stage='end';
   verifier.end();
  }
  result.stage='verify';
  const signature=type==='base64-string'?signatureB64:
   type==='buffer'?Buffer.from(signatureB64,'base64'):
    Uint8Array.from(Buffer.from(signatureB64,'base64'));
  const verified=type==='base64-string'?
   verifier.verify(publicKey,signature,'base64'):verifier.verify(publicKey,signature);
  result.verified=verified===true;
  // A thrown error or non-boolean response cannot count as a passing denial.
  result.passed=verified===expectedVerified;
  result.stage='done';
 }catch(error){
  result.errorName=String(error?.name||'Error').slice(0,40);
  // This probe only uses public fixture material.
  result.errorMessage=String(error?.message||'unknown').slice(0,240)
   .replace(/[\r\n\t]/g,' ').replace(/-----BEGIN[^-]*-----/g,'[PUBLIC TEST KEY]');
 }
 return result;
}
export function runPublicCryptoSelftest({createVerifier=createVerify}={}){
 // Prove the canonical SHA-256 digest with both key types, and retain
 // the supported legacy RSA identifier until live parity is established.
 const rsa=VECTORS.find(vector=>vector.keyType==='RSA-2048');
 const vectors=[VECTORS[0],{...rsa,algorithm:'sha256'},rsa];
 return vectors.flatMap(vector=>
  ['base64-string','buffer','uint8array'].flatMap(type=>
   [true,false].map(expected=>probe(vector,type,expected,createVerifier))));
}
export default async function(req,res){
 res.setHeader('Cache-Control','private, no-store');
 if(req.member?.handle!==OWNER)
  return res.status(403).json({ok:false,reason:'owner-identity-required'});
 if(req.method!=='GET')
  return res.status(405).json({ok:false,reason:'method-not-allowed'});
 const results=runPublicCryptoSelftest();
 const ok=results.every(result=>result.passed);
 return res.status(ok?200:503).json({ok,temporary:true,
  excludedAlgorithms:EXCLUDED_ALGORITHMS,results});
}
