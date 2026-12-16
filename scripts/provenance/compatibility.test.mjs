import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign, verify } from 'node:crypto';
import { attestProvenance } from '@actions/attest';
import { DSSEBundleBuilder } from '@sigstore/sign';
import { bundleFromJSON, bundleToJSON } from '@sigstore/bundle';

test('patched signing stack produces a DSSE bundle that binds the payload and type', async () => {
  assert.equal(typeof attestProvenance, 'function');
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const data = Buffer.from('{"fixture":"non-production"}');
  const type = 'application/vnd.in-toto+json';
  const signer = {
    sign: async bytes => ({
      signature: sign('sha256', bytes, privateKey),
      key: { $case: 'publicKey', publicKey: publicKey.export({ type: 'spki', format: 'pem' }), hint: 'local-test' }
    })
  };
  const builder = new DSSEBundleBuilder({ signer, witnesses: [] });
  const bundle = await builder.create({ data, type });
  const json = bundleToJSON(bundle);
  const parsed = bundleFromJSON(json);
  assert.equal(parsed.content.$case, 'dsseEnvelope');
  const envelope = parsed.content.dsseEnvelope;
  assert.equal(envelope.payloadType, type);
  assert.deepEqual(Buffer.from(envelope.payload), data);
  const signature = Buffer.from(envelope.signatures[0].sig);
  const pae = (t, p) => Buffer.concat([Buffer.from('DSSEv1 ' + Buffer.byteLength(t) + ' ' + t + ' ' + p.length + ' '), p]);
  assert.equal(verify('sha256', pae(type, data), publicKey, signature), true);
  assert.equal(verify('sha256', pae('application/json', data), publicKey, signature), false);
  assert.equal(verify('sha256', pae(type, Buffer.from('tampered')), publicKey, signature), false);
});
