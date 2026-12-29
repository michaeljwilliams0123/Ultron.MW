import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import {
  verifyGitHubSignature,
  buildIngestInsertSql,
  buildAbsorptionUpsertSql,
  buildLeaseClaimSql,
  buildMcpUiResource,
  triageWithNanoLocal,
  createEdgeRouterHandler,
} from './ultron-router-bindings.mjs';
import { UltronBrainRouter } from './ultron-router-scaffold.mjs';

test('verifies GitHub HMAC-SHA256 signatures in constant time', () => {
  const secret = 'test-webhook-secret';
  const body = JSON.stringify({ action: 'opened', targetPr: 903 });
  const validSig = 'sha256=' + createHmac('sha256', secret).update(body).digest('hex');

  assert.equal(verifyGitHubSignature(body, validSig, secret).valid, true);
  assert.equal(verifyGitHubSignature(body, 'sha256=' + '0'.repeat(64), secret).valid, false);
  assert.equal(verifyGitHubSignature(body, 'bad-header', secret).valid, false);
  assert.equal(verifyGitHubSignature(body, validSig, '').valid, false);
});

test('generates strictly parameterized Neon SQL with zero raw value interpolation', () => {
  const router = new UltronBrainRouter();
  const injection = "x'); DROP TABLE brain_tasks; --";
  const res = router.ingest({
    source: 'chat',
    eventType: 'task_upsert',
    sourceId: 'inj-1',
    authority: 'live_provider',
    payload: { topicKey: 'sec:test', summary: injection },
  });

  const insertSql = buildIngestInsertSql(res.record);
  assert.equal(insertSql.text.includes(injection), false);
  assert.equal(insertSql.values.length, 15);
  assert.ok(insertSql.text.includes('ON CONFLICT (idempotency_key) DO NOTHING'));

  const upsertSql = buildAbsorptionUpsertSql(res.absorbed.entry);
  assert.equal(upsertSql.text.includes(injection), false);
  assert.ok(upsertSql.text.includes('EXCLUDED.authority_rank >= public.brain_absorption_index.authority_rank'));

  const leaseSql = buildLeaseClaimSql('worker-cf', 120, res.record.idempotencyKey);
  assert.equal(leaseSql.values.length, 3);
  assert.ok(leaseSql.text.includes('fencing_token'));
});

test('emits MCP-UI spec-compliant resource with HTML escaping', () => {
  const router = new UltronBrainRouter();
  const res = router.ingest({
    source: 'chat',
    eventType: 'chat_message',
    payload: { summary: '<script>alert(1)</script> Approve receipt' },
  });
  const ui = buildMcpUiResource(res.record);
  assert.equal(ui.mimeType, 'text/html;profile=mcp-app');
  assert.ok(ui.uri.startsWith('ultron://ui/router/'));
  assert.equal(ui.text.includes('<script>'), false);
  assert.ok(ui.text.includes('&lt;script&gt;'));
});

test('triageWithNanoLocal falls back cleanly and never downgrades deterministic risk tier', async () => {
  const event = { eventType: 'secret_rotation', payload: { summary: 'Rotate API token' } };
  const fallback = await triageWithNanoLocal(event, {});
  assert.equal(fallback.engine, 'deterministic_fallback');
  assert.equal(fallback.tier, 'tier3_privileged');

  const fakeGlobal = {
    LanguageModel: {
      availability: async () => 'available',
      create: async () => ({
        prompt: async () => 'tier0_read',
        destroy: () => {},
      }),
    },
  };
  const guarded = await triageWithNanoLocal(event, fakeGlobal);
  assert.equal(guarded.engine, 'chrome_nano');
  assert.equal(guarded.tier, 'tier3_privileged');
});

test('Cloudflare edge handler verifies webhook HMAC, deduplicates replays, and runs cron watchdog', async () => {
  const secret = 'edge-secret';
  const handler = createEdgeRouterHandler({ webhookSecret: secret });
  const body = JSON.stringify({ eventType: 'pr_remediate', targetPr: 903, targetBranch: 'gemini/668-risk-classifier' });
  const sig = 'sha256=' + createHmac('sha256', secret).update(body).digest('hex');

  const unauth = await handler.fetch(new Request('https://ultron.local/tunnel/github', { method: 'POST', body }));
  assert.equal(unauth.status, 401);

  const first = await handler.fetch(new Request('https://ultron.local/tunnel/github', {
    method: 'POST',
    headers: { 'x-hub-signature-256': sig, 'x-github-event': 'pull_request', 'x-github-delivery': 'deliv-1' },
    body,
  }));
  assert.equal(first.status, 202);
  const firstJson = await first.json();
  assert.equal(firstJson.duplicate, false);
  assert.equal(firstJson.uiResource.mimeType, 'text/html;profile=mcp-app');

  const replay = await handler.fetch(new Request('https://ultron.local/tunnel/github', {
    method: 'POST',
    headers: { 'x-hub-signature-256': sig, 'x-github-event': 'pull_request', 'x-github-delivery': 'deliv-1' },
    body,
  }));
  assert.equal(replay.status, 200);
  assert.equal((await replay.json()).duplicate, true);

  const cronRes = await handler.scheduled(
    { scheduledTime: Date.parse('2026-12-28T03:21:00Z') },
    {
      schedulerSlots: [{ slot_key: '2026-12-27T18:00Z', actual_pickup_at: '2026-12-27T18:17:51.793Z' }],
      activeCloudflareVersion: '2c98e351-007e-49b3-9131-0a78def84fab',
      activeSourceSha: 'e49ee6ffd160ef2650ab4b6c3a5433463c3a6f9d',
      latestNeonReceipt: { release_id: 'cf-edge-shield-fb9dca18', source_sha: '16fa4eec' },
      appliedTables: ['brain_scheduler_slots'],
      requiredTables: ['brain_scheduler_slots', 'delegated_enrollment_activations'],
    },
  );
  assert.equal(cronRes.findingsCount, 3);
  assert.equal(cronRes.ingestedCount, 3);
});
