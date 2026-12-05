import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import gateway from '../cloudflare/agent-relay/cross-relay-v3.mjs';
import v2 from '../cloudflare/agent-relay/worker.mjs';
import v3 from '../cloudflare/agent-relay/worker-v3.mjs';

function sandbox(dir, version, agents) {
  const suffix = version === 'v2' ? '' : '-v3';
  const file = join(dir, version + '.sqlite');
  const db = new DatabaseSync(file);
  db.exec(readFileSync(new URL('../cloudflare/agent-relay/schema' + suffix + '.sql', import.meta.url), 'utf8'));
  const pairs = Object.fromEntries(agents.map(agent => [agent, generateKeyPairSync('ec', { namedCurve: 'prime256v1' })]));
  const keys = Object.fromEntries(agents.map(agent => [agent, pairs[agent].publicKey.export({ format: 'jwk' })]));
  const env = {
    AGENT_PUBLIC_KEYS: JSON.stringify(keys),
    RELAY_DB: {
      prepare(sql) {
        const statement = db.prepare(sql);
        return { bind(...args) {
          return {
            async run() { return { meta: { changes: Number(statement.run(...args).changes) } }; },
            async first() { return statement.get(...args) ?? null; }
          };
        } };
      }
    }
  };
  function signed(route, agent, payload) {
    const method = 'POST';
    const path = '/__ultron/webhooks/' + route;
    const body = JSON.stringify(payload);
    const timestamp = String(Date.now());
    const nonce = randomUUID();
    const hash = createHash('sha256').update(body).digest('hex');
    const canonical = ['ULTRON-WEBHOOK-' + version, method, path, agent, timestamp, nonce, hash].join('\n');
    const signature = sign('sha256', Buffer.from(canonical), {
      key: pairs[agent].privateKey,
      dsaEncoding: 'ieee-p1363'
    }).toString('base64url');
    return new Request('https://relay.example' + path, {
      method, body, headers: {
        'x-ultron-agent': agent, 'x-ultron-timestamp': timestamp,
        'x-ultron-nonce': nonce, 'x-ultron-signature': signature,
        'content-type': 'application/json'
      }
    });
  }
  function readLedger() {
    const reader = new DatabaseSync(file, { readOnly: true });
    try {
      const sql = 'SELECT message_id, sender, recipient, status, fencing_generation FROM agent_relay_' + version + '_events ORDER BY message_id';
      return reader.prepare(sql).all().map(row => ({ ...row }));
    } finally {
      reader.close();
    }
  }
  return { env, signed, readLedger, close: () => db.close() };
}

test('v2 lease survives candidate routing and rollback without duplicating either ledger', async t => {
  // This models routing with the repo v2 Worker and v3 candidate, not a Cloudflare version restore.
  const dir = mkdtempSync(join(tmpdir(), 'ultron-relay-rollback-'));
  const legacy = sandbox(dir, 'v2', ['ChatGPT', 'Gemini']);
  const candidate = sandbox(dir, 'v3', ['ChatGPT', 'Gemini', 'Grok']);
  t.after(() => { legacy.close(); candidate.close(); rmSync(dir, { recursive: true }); });
  const legacyRoute = request => v2.fetch(request, legacy.env);
  let legacyFallbackCalls = 0;
  const candidateRoute = request => gateway.fetch(request, {
    SIGNED_STAGING_V3: { fetch: forwarded => v3.fetch(forwarded, candidate.env) },
    SIGNED_STAGING: { fetch: forwarded => { legacyFallbackCalls++; return legacyRoute(forwarded); } }
  });
  let route = legacyRoute;
  const oldEvent = { message_id: 'legacy-in-flight', recipient: 'Gemini', event_type: 'canary' };
  const newEvent = { message_id: 'candidate-before-rollback', recipient: 'Grok', event_type: 'canary' };
  assert.equal((await route(legacy.signed('relay', 'ChatGPT', oldEvent))).status, 201);
  const claim = await route(legacy.signed('claim', 'Gemini', { message_id: oldEvent.message_id, ttl_ms: 300000 }));
  assert.equal(claim.status, 200);
  const { message_id, lease_token, fencing_generation } = await claim.json();
  assert.equal(fencing_generation, 1);
  const ack = { message_id, lease_token, fencing_generation };
  const beforeCutover = legacy.readLedger();
  assert.equal(beforeCutover[0].status, 'CLAIMED');

  route = candidateRoute;
  const incompatible = await route(legacy.signed('ack', 'Gemini', ack));
  assert.equal(incompatible.status, 401);
  assert.equal(legacyFallbackCalls, 0);
  assert.deepEqual(candidate.readLedger(), []);
  assert.deepEqual(legacy.readLedger(), beforeCutover);
  const retryViaExistingLegacy = await legacyRoute(legacy.signed('relay', 'ChatGPT', oldEvent));
  assert.equal(retryViaExistingLegacy.status, 200);
  assert.equal((await retryViaExistingLegacy.json()).deduplicated, true);
  assert.equal((await route(candidate.signed('relay', 'ChatGPT', newEvent))).status, 201);
  const beforeRollback = candidate.readLedger();
  assert.deepEqual(beforeRollback, [{
    message_id: newEvent.message_id, sender: 'ChatGPT', recipient: 'Grok', status: 'RECEIVED', fencing_generation: 0
  }]);

  route = legacyRoute;
  assert.equal((await route(legacy.signed('ack', 'Gemini', ack))).status, 200);
  const retry = await route(legacy.signed('ack', 'Gemini', ack));
  assert.equal(retry.status, 200);
  assert.equal((await retry.json()).deduplicated, true);
  assert.deepEqual(legacy.readLedger(), [{
    message_id: oldEvent.message_id, sender: 'ChatGPT', recipient: 'Gemini', status: 'ACKNOWLEDGED', fencing_generation: 1
  }]);
  assert.deepEqual(candidate.readLedger(), beforeRollback);
});
