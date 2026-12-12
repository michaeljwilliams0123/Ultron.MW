// Verify that locally enrolled Grok files form a matching P-256 relay signer.
// Never prints private keys, public key coordinates, signatures or requests.
import { readFileSync } from 'node:fs';
import { createPrivateKey, createPublicKey, createHash, verify } from 'node:crypto';
import { signGrokRelayV3, validateGrokPublicJwk } from './relay-v3-grok-signer.mjs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

export function verifyLocalGrokKeyPair(privatePath, publicPath) {
  if (!privatePath || !publicPath) throw new Error('key-file-paths-required');
  const privateKey = createPrivateKey(readFileSync(privatePath));
  const jwk = validateGrokPublicJwk(JSON.parse(readFileSync(publicPath, 'utf8')));
  const publicKey = createPublicKey({ key: jwk, format: 'jwk' });
  const ts = Date.now();
  const path = '/__ultron/webhooks/events?recipient=Grok';
  const nonce = 'local-grok-signer-check-123456';
  const headers = signGrokRelayV3({
    privateKey, method: 'GET', pathWithQuery: path,
    timestamp: ts, nonce,
  });
  const bodyHash = createHash('sha256').update('').digest('hex');
  const canonical = ['ULTRON-WEBHOOK-v3', 'GET', path, 'Grok',
    String(ts), nonce, bodyHash].join('\n');
  const matches = verify('sha256', Buffer.from(canonical), {
    key: publicKey, dsaEncoding: 'ieee-p1363',
  }, Buffer.from(headers['x-ultron-signature'], 'base64url'));
  // Do not output authentication header or private/public key bytes.
  return { algorithm: 'EC', curve: 'P-256', localSignerVerified: matches };
}

if (process.argv[1] && import.meta.url === new URL('file:///' + process.argv[1].replace(/\\/g, '/').replace(/^\//, '')).href) {
  try {
    const state = verifyLocalGrokKeyPair(
      process.env.ULTRON_GROK_PRIVATE_KEY_FILE,
      process.env.ULTRON_GROK_PUBLIC_JWK_FILE,
    );
    console.log(JSON.stringify(state));
    if (!state.localSignerVerified) process.exitCode = 1;
  } catch {
    console.error('GROK_LOCAL_SIGNER_VERIFICATION_FAILED');
    process.exitCode = 1;
  }
}
