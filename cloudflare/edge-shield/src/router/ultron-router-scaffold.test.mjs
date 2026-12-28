import test from 'node:test';
import assert from 'node:assert/strict';
import {
  UltronBrainRouter,
  inspectRuntimeHealth,
  ROUTER_CONSTANTS,
} from './ultron-router-scaffold.mjs';

test('deduplicates identical tunneled events across replays', () => {
  const router = new UltronBrainRouter();
  const payload = {
    source: 'github',
    channel: 'prs',
    eventType: 'pr_remediate',
    sourceId: 'pr-903-0346e01c',
    authority: 'live_provider',
    payload: { topicKey: 'pr:903', summary: 'Risk classifier shadow PR ready for review' },
  };
  const first = router.ingest(payload);
  const second = router.ingest(payload);

  assert.equal(first.accepted, true);
  assert.equal(first.duplicate, false);
  assert.equal(second.accepted, false);
  assert.equal(second.duplicate, true);
  assert.equal(second.status, 'NO_NEW_ACTION');
  assert.equal(router.snapshot().totalIngested, 1);
});

test('enforces authority precedence during brain absorption', () => {
  const router = new UltronBrainRouter();
  router.ingest({
    source: 'neon',
    channel: 'control',
    eventType: 'runtime_status',
    authority: 'live_provider',
    payload: { topicKey: 'runtime:paused', summary: 'paused=false (v11)' },
  });

  const lower = router.ingest({
    source: 'chat',
    channel: 'general',
    eventType: 'chat_message',
    authority: 'inferred_memory',
    payload: { topicKey: 'runtime:paused', summary: 'probably paused' },
  });
  assert.equal(lower.absorbed.updated, false);
  assert.equal(router.memoryIndex.get('runtime:paused').summary, 'paused=false (v11)');

  const owner = router.ingest({
    source: 'owner',
    channel: 'command',
    eventType: 'chat_message',
    authority: 'owner_explicit',
    payload: { topicKey: 'runtime:paused', summary: 'owner confirmed unpaused' },
  });
  assert.equal(owner.absorbed.updated, true);
  assert.equal(router.memoryIndex.get('runtime:paused').authority, 'owner_explicit');
});

test('blocks Hatchable, PR #887, protected branches, and paid spend deterministically', () => {
  const router = new UltronBrainRouter();

  const hatchable = router.ingest({
    source: 'scheduler',
    eventType: 'deploy_check',
    provider: 'hatchable',
    payload: { summary: 'Attempt Hatchable poll' },
  });
  assert.equal(hatchable.record.status, 'BLOCKED_POLICY');

  const pr887 = router.ingest({
    source: 'github',
    eventType: 'pr_remediate',
    targetPr: 887,
    targetBranch: 'fix/council-unknown-delta-gating',
    payload: { summary: 'Touch frozen PR #887' },
  });
  assert.equal(pr887.record.status, 'BLOCKED_POLICY');

  const mainPush = router.ingest({
    source: 'github',
    eventType: 'pr_remediate',
    targetBranch: 'main',
    payload: { summary: 'Direct push to main' },
  });
  assert.equal(mainPush.record.status, 'BLOCKED_POLICY');

  const paid = router.ingest({
    source: 'cloudflare',
    eventType: 'task_upsert',
    estimatedCostUsd: 5.0,
    payload: { summary: 'Upgrade plan' },
  });
  assert.equal(paid.record.status, 'BLOCKED_OWNER');
  assert.equal(paid.record.requiresOwner, true);
});

test('protects the 100 MB recovery reserve of the 400 MB/day bandwidth budget', () => {
  const router = new UltronBrainRouter({ dailyBandwidthUsedMb: 295 });
  const deferred = router.ingest({
    source: 'chat',
    eventType: 'chat_message',
    estimatedBandwidthMb: 10,
    payload: { summary: 'Heavy chat sync' },
  });
  assert.equal(deferred.record.status, 'BLOCKED_QUOTA');
  assert.equal(ROUTER_CONSTANTS.DAILY_BANDWIDTH_TARGET_MB - ROUTER_CONSTANTS.BANDWIDTH_RESERVE_MB, 300);

  // Tier 2 runtime recovery still passes through reserve
  const watchdog = router.ingest({
    source: 'neon_watchdog',
    eventType: 'cron_gap_detected',
    authority: 'live_provider',
    estimatedBandwidthMb: 1,
    payload: { summary: 'Urgent cron gap alert' },
  });
  assert.equal(watchdog.record.status, 'DISCOVERED');
  assert.equal(watchdog.record.lane, 'cron_watchdog');
});

test('detects live 2026-12-28 evening audit findings: 9h gap, receipt #20 drift, missing #906 tables', () => {
  const findings = inspectRuntimeHealth({
    nowIso: '2026-12-28T03:21:00Z',
    schedulerSlots: [
      {
        slot_key: '2026-12-27T18:00Z',
        actual_pickup_at: '2026-12-27T18:17:51.793Z',
        completion_status: 'done',
      },
    ],
    activeCloudflareVersion: '2c98e351-007e-49b3-9131-0a78def84fab',
    activeSourceSha: 'e49ee6ffd160ef2650ab4b6c3a5433463c3a6f9d',
    latestNeonReceipt: {
      release_id: 'cf-edge-shield-fb9dca18-5cc7-4201-8d80-6708f511a97a',
      source_sha: '16fa4eec328f76ab22e4c420b1183ecc2692e46f',
    },
    appliedTables: ['brain_scheduler_slots', 'brain_deployment_release_receipts'],
    requiredTables: ['brain_scheduler_slots', 'delegated_enrollment_activations'],
  });

  const types = findings.map((f) => f.eventType).sort();
  assert.deepEqual(types, ['cron_gap_detected', 'migration_drift_detected', 'receipt_drift_detected']);
  assert.equal(findings.find((f) => f.eventType === 'cron_gap_detected').payload.gapHours, 9);
});

test('enforces monotonic fencing tokens and legal state transitions', () => {
  const router = new UltronBrainRouter();
  router.ingest({
    source: 'tasks',
    eventType: 'task_upsert',
    sourceId: 'task-1',
    authority: 'live_provider',
    payload: { summary: 'Reconcile receipt #21' },
  });

  const claimed = router.claimNext('worker-gemini', ['task_upsert']);
  assert.ok(claimed);
  assert.equal(claimed.fencingToken, 1);

  assert.throws(() => router.transition(claimed.idempotencyKey, 999, 'EXECUTING'), /Stale fencing token/);
  assert.throws(() => router.transition(claimed.idempotencyKey, 1, 'VERIFIED'), /Illegal transition/);

  router.transition(claimed.idempotencyKey, 1, 'EXECUTING');
  router.transition(claimed.idempotencyKey, 1, 'VERIFYING');
  router.transition(claimed.idempotencyKey, 1, 'VERIFIED', 'Readback matched');

  assert.equal(router.snapshot().byStatus.VERIFIED, 1);
  assert.equal(router.snapshot().receiptCount, 5);
});
