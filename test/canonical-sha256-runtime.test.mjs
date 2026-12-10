import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {createSign,createVerify,generateKeyPairSync,sign,verify} from 'node:crypto';

const root=fileURLToPath(new URL('../',import.meta.url));
// These hosted call sites remain deliberately unchanged until the live
// RSA-2048 canonical sha256 probe passes on the deployed host.
const hostedExceptions=new Set([
 'cloud/hatchable/lib/council-oidc.js',
 'cloud/hatchable/lib/github-oidc-release-identity.js'
]);
test('tracked production JS/TS uses canonical SHA-256 Node digest arguments',()=>{
 const paths=execFileSync('git',['ls-files','-z','--','*.js','*.mjs','*.cjs','*.ts','*.mts','*.cts'],{cwd:root,encoding:'utf8'}).split('\0').filter(Boolean);
 const violations=[];
 for(const path of paths){
  if(path.startsWith('test/')||path.includes('/vendor/')||/\.(?:test|spec)\./.test(path))continue;
  const source=readFileSync(new URL('../'+path,import.meta.url),'utf8');
  const aliases=/\b(createHash|createHmac|createSign|createVerify|createVerifier|createSigner|sign|verify|cryptoVerify|verifySignature)\s*\(\s*(['"])(RSA-SHA256|SHA256|SHA-256|ecdsa-sha256|ECDSA-SHA256|ES256|RS256)\2/g;
  for(const match of source.matchAll(aliases)){
   if(hostedExceptions.has(path)&&match[1]==='createVerify'&&match[3]==='RSA-SHA256')continue;
   violations.push(path+': '+match[1]+'('+match[3]+')');
  }
 }
 assert.deepEqual(violations,[]);
});
test('canonical RSA SHA-256 signs identical bytes and rejects altered payloads',()=>{
 const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048});
 const message=Buffer.from('canonical-digest-regression-fixture','utf8');
 const altered=Buffer.from('canonical-digest-regression-fixture!','utf8');
 const legacy=createSign('RSA-SHA256').update(message).sign(privateKey);
 const canonical=createSign('sha256').update(message).sign(privateKey);
 assert.deepEqual(canonical,legacy);
 assert.deepEqual(sign('sha256',message,privateKey),legacy);
 assert.equal(createVerify('sha256').update(message).verify(publicKey,legacy),true);
 assert.equal(verify('sha256',message,publicKey,legacy),true);
 assert.equal(verify('RSA-SHA256',message,publicKey,canonical),true);
 assert.equal(verify('sha256',altered,publicKey,canonical),false);
});
