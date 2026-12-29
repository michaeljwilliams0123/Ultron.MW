/**
 * Ultron.MW — Advanced Agentic Chat & Tasks Router Scaffold
 *
 * Zero-dependency ESM module for Cloudflare Workers / Node 18+ that scaffolds
 * Ultron's continuous information-tunneling, absorption, and multi-lane routing
 * brain over the existing Neon (`br-damp-glade-ardsqhti`, DB `ultron`) continuum
 * and task tables (`brain_continuum_routes`, `brain_continuum_outbox`,
 * `brain_continuum_receipts`, `brain_tasks`, `brain_events`,
 * `brain_scheduler_slots`, `brain_deployment_release_receipts`).
 *
 * Hard invariants enforced deterministically before any dispatch:
 *   - $0 incremental paid spend
 *   - Disable-and-Retain policy: Hatchable dispatch is always blocked
 *   - Protected branch isolation: never write to `main`, `fix/*`, `codex/*`, or PR #887
 *   - Bandwidth conservation: 400 MB/day target with 100 MB recovery reserve
 *   - Idempotent deduplication via SHA-256 content + source identity digests
 *   - Authority precedence: owner_explicit > live_provider > saved_policy > inferred_memory
 *   - Fencing-token state machine: DISCOVERED -> CLAIMED -> EXECUTING -> VERIFYING -> VERIFIED
 *     (or RECONCILE_REQUIRED | BLOCKED_OWNER | BLOCKED_QUOTA | BLOCKED_POLICY)
 */

import { createHash } from 'node:crypto';

export const ROUTER_CONSTANTS = Object.freeze({
  DAILY_BANDWIDTH_TARGET_MB: 400,
  BANDWIDTH_RESERVE_MB: 100,
  PROTECTED_BRANCH_PREFIXES: Object.freeze(['fix/', 'codex/']),
  PROTECTED_EXACT_BRANCHES: Object.freeze(['main', 'master']),
  FROZEN_PULL_REQUESTS: Object.freeze([887]),
  BLOCKED_PROVIDERS: Object.freeze(['hatchable']),
  MAX_SCHEDULER_LAG_SECONDS: 300,
  EXPECTED_CRON_MINUTE: 17,
  AUTHORITY_RANK: Object.freeze({
    owner_explicit: 4,
    live_provider: 3,
    saved_policy: 2,
    inferred_memory: 1,
  }),
  VALID_TRANSITIONS: Object.freeze({
    DISCOVERED: Object.freeze(['CLAIMED', 'BLOCKED_OWNER', 'BLOCKED_QUOTA', 'BLOCKED_POLICY', 'NO_NEW_ACTION']),
    CLAIMED: Object.freeze(['EXECUTING', 'RECONCILE_REQUIRED', 'BLOCKED_OWNER', 'BLOCKED_QUOTA']),
    EXECUTING: Object.freeze(['VERIFYING', 'RECONCILE_REQUIRED', 'FAILED']),
    VERIFYING: Object.freeze(['VERIFIED', 'RECONCILE_REQUIRED', 'FAILED']),
    RECONCILE_REQUIRED: Object.freeze(['CLAIMED', 'VERIFIED', 'BLOCKED_OWNER', 'FAILED']),
    VERIFIED: Object.freeze([]),
    BLOCKED_OWNER: Object.freeze([]),
    BLOCKED_QUOTA: Object.freeze([]),
    BLOCKED_POLICY: Object.freeze([]),
    NO_NEW_ACTION: Object.freeze([]),
    FAILED: Object.freeze(['RECONCILE_REQUIRED']),
  }),
});

export function stableSha256(value) {
  const normalized = typeof value === 'string' ? value : JSON.stringify(sortKeysDeep(value));
  return createHash('sha256').update(normalized).digest('hex');
}

function sortKeysDeep(input) {
  if (Array.isArray(input)) return input.map(sortKeysDeep);
  if (input && typeof input === 'object') {
    const out = {};
    for (const key of Object.keys(input).sort()) {
      out[key] = sortKeysDeep(input[key]);
    }
    return out;
  }
  return input;
}

/**
 * Normalize an incoming signal from chat, tasks, GitHub, Cloudflare cron,
 * Neon receipts, or external feeds into a canonical tunnel envelope.
 */
export function normalizeTunnelEvent(raw) {
  if (!raw || typeof raw !== 'object') {
    throw new TypeError('Tunnel event must be a non-null object');
  }
  const source = String(raw.source || 'unknown').trim().toLowerCase();
  const channel = String(raw.channel || 'general').trim().toLowerCase();
  const eventType = String(raw.eventType || raw.type || 'message').trim().toLowerCase();
  const authority = ROUTER_CONSTANTS.AUTHORITY_RANK[raw.authority]
    ? raw.authority
    : 'inferred_memory';
  const observedAt = raw.observedAt || new Date().toISOString();
  const sourceId = String(raw.sourceId || '');
  const payload = raw.payload && typeof raw.payload === 'object' ? raw.payload : {};

  const idempotencyKey = raw.idempotencyKey || stableSha256({
    source,
    channel,
    eventType,
    sourceId: sourceId || null,
    payload,
  });

  const correlationId = raw.correlationId || `ultron-${idempotencyKey.slice(0, 12)}`;

  return {
    idempotencyKey,
    correlationId,
    source,
    channel,
    eventType,
    sourceId: sourceId || null,
    authority,
    authorityRank: ROUTER_CONSTANTS.AUTHORITY_RANK[authority],
    observedAt,
    payload,
    targetBranch: raw.targetBranch || null,
    targetPr: Number.isInteger(raw.targetPr) ? raw.targetPr : null,
    provider: raw.provider ? String(raw.provider).trim().toLowerCase() : null,
    estimatedCostUsd: Number(raw.estimatedCostUsd || 0),
    estimatedBandwidthMb: Number(raw.estimatedBandwidthMb || 0),
  };
}

/**
 * Classify risk tier deterministically for autonomous vs. owner-gated execution.
 */
export function classifyRiskTier(event) {
  const type = event.eventType;
  const text = `${type} ${event.payload?.action || ''} ${event.payload?.summary || ''}`.toLowerCase();

  // Tier 3: privileged / irreversible / billing / secrets / trust-root / visibility
  if (
    type.includes('secret') ||
    type.includes('billing') ||
    type.includes('visibility') ||
    type.includes('trust_root') ||
    type.includes('destructive') ||
    type.includes('scope_trim') ||
    event.payload?.requiresOwnerSignOff === true ||
    /\b(repo\s+visibility|secret\s+rotation|paid\s+upgrade|delete\s+table|drop\s+schema)\b/.test(text)
  ) {
    return 'tier3_privileged';
  }

  // Tier 2: runtime / deployment / schema / cron recovery
  if (
    type.includes('deploy') ||
    type.includes('migration') ||
    type.includes('sql') ||
    type.includes('cron') ||
    type.includes('receipt_drift') ||
    type.includes('runtime') ||
    type.includes('pr_remediate')
  ) {
    return 'tier2_runtime';
  }

  // Tier 1: docs / ledger / task upsert / chat triage
  if (
    type.includes('task') ||
    type.includes('ledger') ||
    type.includes('doc') ||
    type.includes('chat') ||
    type.includes('message')
  ) {
    return 'tier1_docs';
  }

  return 'tier0_read';
}

/**
 * Detect scheduling gaps (such as missed :17 hourly slots) and deployment receipt drift.
 */
export function inspectRuntimeHealth({
  schedulerSlots = [],
  nowIso = new Date().toISOString(),
  activeCloudflareVersion = null,
  activeSourceSha = null,
  latestNeonReceipt = null,
  appliedTables = [],
  requiredTables = [],
}) {
  const findings = [];
  const nowMs = Date.parse(nowIso);

  if (schedulerSlots.length > 0 && Number.isFinite(nowMs)) {
    const sorted = [...schedulerSlots]
      .filter((s) => s.actual_pickup_at || s.actualPickupAt)
      .sort((a, b) =>
        Date.parse(b.actual_pickup_at || b.actualPickupAt) -
        Date.parse(a.actual_pickup_at || a.actualPickupAt),
      );
    const latest = sorted[0];
    if (latest) {
      const latestMs = Date.parse(latest.actual_pickup_at || latest.actualPickupAt);
      const gapHours = Math.floor((nowMs - latestMs) / 3_600_000);
      if (gapHours >= 2) {
        findings.push({
          eventType: 'cron_gap_detected',
          severity: 'high',
          source: 'neon_watchdog',
          channel: 'brain_scheduler_slots',
          authority: 'live_provider',
          sourceId: `slot-gap:${latest.slot_key || latest.slotKey}:${gapHours}h`,
          payload: {
            summary: `Scheduler halted after ${latest.slot_key || latest.slotKey}; ${gapHours}h gap (~${gapHours} missed :${ROUTER_CONSTANTS.EXPECTED_CRON_MINUTE} slots).`,
            latestSlotKey: latest.slot_key || latest.slotKey,
            latestPickupAt: latest.actual_pickup_at || latest.actualPickupAt,
            gapHours,
            verifiedSlots168h: sorted.length,
          },
        });
      }
    }
  }

  if (activeCloudflareVersion && latestNeonReceipt) {
    const receiptVersion = String(latestNeonReceipt.release_id || latestNeonReceipt.releaseId || '');
    const receiptSha = String(latestNeonReceipt.source_sha || latestNeonReceipt.sourceSha || '');
    const versionMismatch = !receiptVersion.includes(activeCloudflareVersion);
    const shaMismatch = Boolean(activeSourceSha && receiptSha && !receiptSha.startsWith(activeSourceSha.slice(0, 8)));

    if (versionMismatch || shaMismatch) {
      findings.push({
        eventType: 'receipt_drift_detected',
        severity: 'high',
        source: 'parity_watchdog',
        channel: 'brain_deployment_release_receipts',
        authority: 'live_provider',
        sourceId: `receipt-drift:${activeCloudflareVersion}:${receiptVersion}`,
        payload: {
          summary: `Active Cloudflare version ${activeCloudflareVersion} (${activeSourceSha || 'unknown SHA'}) differs from Neon receipt ${receiptVersion} (${receiptSha || 'unknown SHA'}).`,
          activeCloudflareVersion,
          activeSourceSha,
          receiptVersion,
          receiptSha,
        },
      });
    }
  }

  if (requiredTables.length > 0) {
    const tableSet = new Set(appliedTables.map((t) => String(t).toLowerCase()));
    const missing = requiredTables.filter((t) => !tableSet.has(String(t).toLowerCase()));
    if (missing.length > 0) {
      findings.push({
        eventType: 'migration_drift_detected',
        severity: 'medium',
        source: 'schema_watchdog',
        channel: 'neon_schema',
        authority: 'live_provider',
        sourceId: `missing-tables:${missing.sort().join(',')}`,
        payload: {
          summary: `Missing expected Neon tables: ${missing.join(', ')}.`,
          missingTables: missing,
        },
      });
    }
  }

  return findings;
}

/**
 * Evaluate policy gates and select the exact agentic execution lane.
 */
export function routeEvent(event, context = {}) {
  const tier = classifyRiskTier(event);
  const dailyBandwidthUsedMb = Number(context.dailyBandwidthUsedMb || 0);
  const usableBandwidthCeilingMb =
    ROUTER_CONSTANTS.DAILY_BANDWIDTH_TARGET_MB - ROUTER_CONSTANTS.BANDWIDTH_RESERVE_MB;

  // 1. Disable-and-Retain policy (zero Hatchable calls)
  if (event.provider && ROUTER_CONSTANTS.BLOCKED_PROVIDERS.includes(event.provider)) {
    return {
      lane: 'blocked_policy',
      tier,
      status: 'BLOCKED_POLICY',
      reason: `Provider "${event.provider}" is blocked under Disable-and-Retain policy.`,
      requiresOwner: false,
      retryable: false,
    };
  }

  // 2. $0 incremental spend guard
  if (event.estimatedCostUsd > 0) {
    return {
      lane: 'owner_escalation',
      tier: 'tier3_privileged',
      status: 'BLOCKED_OWNER',
      reason: `Estimated cost $${event.estimatedCostUsd.toFixed(2)} violates $0 incremental spend policy.`,
      requiresOwner: true,
      retryable: false,
    };
  }

  // 3. Frozen PR guard (e.g., PR #887)
  if (event.targetPr !== null && ROUTER_CONSTANTS.FROZEN_PULL_REQUESTS.includes(event.targetPr)) {
    return {
      lane: 'blocked_policy',
      tier,
      status: 'BLOCKED_POLICY',
      reason: `PR #${event.targetPr} is explicitly frozen and must not be modified.`,
      requiresOwner: false,
      retryable: false,
    };
  }

  // 4. Protected branch ownership guard
  if (event.targetBranch) {
    const branch = event.targetBranch.trim();
    const isExactProtected = ROUTER_CONSTANTS.PROTECTED_EXACT_BRANCHES.includes(branch);
    const isPrefixProtected = ROUTER_CONSTANTS.PROTECTED_BRANCH_PREFIXES.some((p) => branch.startsWith(p));
    if (isExactProtected || isPrefixProtected) {
      return {
        lane: 'blocked_policy',
        tier,
        status: 'BLOCKED_POLICY',
        reason: `Direct writes to branch "${branch}" are prohibited; use a dedicated worker branch.`,
        requiresOwner: false,
        retryable: false,
      };
    }
  }

  // 5. Bandwidth reserve guard (protect 100 MB reserve of 400 MB/day target)
  const projectedMb = dailyBandwidthUsedMb + event.estimatedBandwidthMb;
  if (projectedMb > usableBandwidthCeilingMb && tier !== 'tier2_runtime') {
    return {
      lane: 'deferred_quota',
      tier,
      status: 'BLOCKED_QUOTA',
      reason: `Projected bandwidth ${projectedMb} MB exceeds discretionary ceiling ${usableBandwidthCeilingMb} MB (100 MB reserve protected).`,
      requiresOwner: false,
      retryable: true,
    };
  }

  // 6. Tier 3 always escalates to owner
  if (tier === 'tier3_privileged') {
    return {
      lane: 'owner_escalation',
      tier,
      status: 'BLOCKED_OWNER',
      reason: 'Tier 3 privileged or irreversible change requires explicit owner sign-off.',
      requiresOwner: true,
      retryable: false,
    };
  }

  // 7. Deterministic lane routing
  let lane = 'absorb_only';
  if (event.eventType === 'cron_gap_detected') lane = 'cron_watchdog';
  else if (event.eventType === 'receipt_drift_detected') lane = 'receipt_reconcile';
  else if (event.eventType === 'migration_drift_detected') lane = 'schema_migration_prep';
  else if (event.eventType.includes('pr')) lane = 'pr_remediate';
  else if (event.eventType.includes('task')) lane = 'task_upsert';
  else if (event.eventType.includes('chat') || event.eventType.includes('message')) lane = 'chat_reply';

  return {
    lane,
    tier,
    status: 'DISCOVERED',
    reason: `Routed ${event.source}/${event.eventType} to ${lane} (${tier}).`,
    requiresOwner: false,
    retryable: true,
  };
}

/**
 * In-memory reference implementation of Ultron's Tunnel & Tasks Router Brain
 * with deduplication, authority-precedence absorption, outbox lease fencing,
 * and append-only receipts.
 */
export class UltronBrainRouter {
  constructor(options = {}) {
    this.seenKeys = new Set();
    this.memoryIndex = new Map(); // topicKey -> absorbed fact
    this.outbox = new Map(); // idempotencyKey -> task record
    this.receipts = [];
    this.leaseCounter = 0;
    this.dailyBandwidthUsedMb = Number(options.dailyBandwidthUsedMb || 0);
  }

  ingest(rawEvent) {
    const event = normalizeTunnelEvent(rawEvent);

    if (this.seenKeys.has(event.idempotencyKey)) {
      return {
        accepted: false,
        duplicate: true,
        idempotencyKey: event.idempotencyKey,
        correlationId: event.correlationId,
        status: 'NO_NEW_ACTION',
      };
    }

    this.seenKeys.add(event.idempotencyKey);
    const decision = routeEvent(event, { dailyBandwidthUsedMb: this.dailyBandwidthUsedMb });
    this.dailyBandwidthUsedMb += event.estimatedBandwidthMb;

    const record = {
      idempotencyKey: event.idempotencyKey,
      correlationId: event.correlationId,
      event,
      lane: decision.lane,
      tier: decision.tier,
      status: decision.status,
      reason: decision.reason,
      requiresOwner: decision.requiresOwner,
      fencingToken: null,
      ownerWorker: null,
      updatedAt: event.observedAt,
    };

    this.outbox.set(event.idempotencyKey, record);

    const absorbed = this.absorbFact(event);
    this.#appendReceipt(record, 'ingest', decision.reason);

    return {
      accepted: true,
      duplicate: false,
      absorbed,
      record,
    };
  }

  /**
   * Absorb a signal into Ultron's indexed knowledge state respecting
   * strict authority precedence:
   *   owner_explicit (4) > live_provider (3) > saved_policy (2) > inferred_memory (1)
   */
  absorbFact(event) {
    const topicKey = event.payload?.topicKey || `${event.source}:${event.channel}:${event.eventType}`;
    const existing = this.memoryIndex.get(topicKey);

    if (existing && existing.authorityRank > event.authorityRank) {
      return {
        updated: false,
        topicKey,
        reason: `Retained higher-authority fact (${existing.authority} > ${event.authority}).`,
      };
    }

    const entry = {
      topicKey,
      authority: event.authority,
      authorityRank: event.authorityRank,
      summary: event.payload?.summary || `${event.source}:${event.eventType}`,
      sourceId: event.sourceId,
      observedAt: event.observedAt,
      digest: event.idempotencyKey,
    };
    this.memoryIndex.set(topicKey, entry);
    return { updated: true, topicKey, entry };
  }

  /**
   * Claim the next routable item with a monotonic fencing token.
   */
  claimNext(workerId, allowedLanes = null) {
    const candidates = [...this.outbox.values()]
      .filter((item) => item.status === 'DISCOVERED' || item.status === 'RECONCILE_REQUIRED')
      .filter((item) => !allowedLanes || allowedLanes.includes(item.lane));

    if (candidates.length === 0) return null;

    const target = candidates[0];
    this.leaseCounter += 1;
    target.fencingToken = this.leaseCounter;
    target.ownerWorker = workerId;
    target.status = 'CLAIMED';
    target.updatedAt = new Date().toISOString();
    this.#appendReceipt(target, 'claim', `Claimed by ${workerId} with fence=${target.fencingToken}`);
    return target;
  }

  /**
   * Transition an outbox task while enforcing the fencing token and legal state edges.
   */
  transition(idempotencyKey, fencingToken, nextStatus, detail = '') {
    const record = this.outbox.get(idempotencyKey);
    if (!record) {
      throw new Error(`Unknown outbox record: ${idempotencyKey}`);
    }
    if (record.fencingToken !== fencingToken) {
      throw new Error(`Stale fencing token ${fencingToken} (current ${record.fencingToken})`);
    }
    const allowed = ROUTER_CONSTANTS.VALID_TRANSITIONS[record.status] || [];
    if (!allowed.includes(nextStatus)) {
      throw new Error(`Illegal transition ${record.status} -> ${nextStatus}`);
    }
    record.status = nextStatus;
    record.updatedAt = new Date().toISOString();
    this.#appendReceipt(record, 'transition', detail || `${nextStatus}`);
    return record;
  }

  snapshot() {
    const byStatus = {};
    const byLane = {};
    for (const item of this.outbox.values()) {
      byStatus[item.status] = (byStatus[item.status] || 0) + 1;
      byLane[item.lane] = (byLane[item.lane] || 0) + 1;
    }
    return {
      totalIngested: this.seenKeys.size,
      absorbedTopics: this.memoryIndex.size,
      dailyBandwidthUsedMb: this.dailyBandwidthUsedMb,
      receiptCount: this.receipts.length,
      byStatus,
      byLane,
    };
  }

  #appendReceipt(record, phase, detail) {
    this.receipts.push({
      seq: this.receipts.length + 1,
      correlationId: record.correlationId,
      idempotencyKey: record.idempotencyKey,
      lane: record.lane,
      phase,
      status: record.status,
      fencingToken: record.fencingToken,
      detail,
      recordedAt: new Date().toISOString(),
    });
  }
}
