/**
 * Ultron.MW Scheduler Stall Preflight & Alert Module
 * Zero-dependency ESM helper for cloudflare/edge-shield/src/router/
 *
 * Closes the silent subrequest-#1 failure blind spot verified on 2026-12-28:
 * Cloudflare cron `17 * * * *` threw `authenticated-github-readback-unavailable`
 * for 23 consecutive hours (subrequests=1 vs 6 healthy) without classifying
 * whether GITHUB_TOKEN failed auth (401/403), repo lookup (404), rate-limit (429),
 * or metadata mismatch.
 */

export const EXPECTED_REPO_ID = 1424939667;
export const EXPECTED_REPO_FULL_NAME = "michaeljwilliams0123/Ultron.MW";
export const EXPECTED_DEFAULT_BRANCH = "main";
export const SLOT_STALL_THRESHOLD_MS = 90 * 60 * 1000; // 90 minutes
export const TARGET_168H_SLOTS = 168;

/**
 * Classifies a GitHub metadata/ref read failure without leaking secrets.
 */
export function classifyReadFailure({
  status = 0,
  redirected = false,
  metadata = null,
  expectedRepoId = EXPECTED_REPO_ID,
  expectedRepo = EXPECTED_REPO_FULL_NAME,
  expectedBranch = EXPECTED_DEFAULT_BRANCH,
} = {}) {
  if (redirected) {
    return {
      code: "redirect_rejected",
      retryable: false,
      severity: "critical",
      ownerActionRequired: true,
      summary: "GitHub API redirected; manual redirect policy blocked response.",
    };
  }
  if (status === 401 || status === 403) {
    return {
      code: "token_auth_failed",
      retryable: false,
      severity: "critical",
      ownerActionRequired: true,
      summary: `GitHub returned HTTP ${status}. Rotate or restore Cloudflare secret GITHUB_TOKEN with Contents: Read and Metadata: Read.`,
    };
  }
  if (status === 404) {
    return {
      code: "repo_not_found_or_inaccessible",
      retryable: false,
      severity: "critical",
      ownerActionRequired: true,
      summary: `GitHub returned HTTP 404 for ${expectedRepo}. Verify GITHUB_TOKEN has access to the private repository.`,
    };
  }
  if (status === 429) {
    return {
      code: "rate_limited",
      retryable: true,
      severity: "warning",
      ownerActionRequired: false,
      summary: "GitHub returned HTTP 429 rate limit.",
    };
  }
  if (status >= 500 && status <= 599) {
    return {
      code: "transient_upstream",
      retryable: true,
      severity: "warning",
      ownerActionRequired: false,
      summary: `GitHub returned transient HTTP ${status}.`,
    };
  }
  if (status === 200) {
    if (!metadata || typeof metadata !== "object") {
      return {
        code: "repo_metadata_missing",
        retryable: false,
        severity: "critical",
        ownerActionRequired: true,
        summary: "GitHub returned HTTP 200 with empty or invalid repository metadata.",
      };
    }
    if (
      metadata.id !== expectedRepoId ||
      metadata.full_name !== expectedRepo ||
      metadata.private !== true ||
      metadata.default_branch !== expectedBranch
    ) {
      return {
        code: "repo_metadata_mismatch",
        retryable: false,
        severity: "critical",
        ownerActionRequired: true,
        summary: `Repository metadata mismatch (id=${metadata.id}, full_name=${metadata.full_name}, private=${metadata.private}, default_branch=${metadata.default_branch}).`,
      };
    }
    return {
      code: "ok",
      retryable: false,
      severity: "info",
      ownerActionRequired: false,
      summary: "Authenticated GitHub repository metadata verified.",
    };
  }
  return {
    code: "unknown_read_failure",
    retryable: false,
    severity: "critical",
    ownerActionRequired: true,
    summary: `Unexpected GitHub read outcome (status=${status}).`,
  };
}

/**
 * Evaluates live scheduler health from Neon slot progress + Cloudflare invocation telemetry.
 */
export function evaluateSchedulerHealth({
  latestSlotKey,
  nowMs = Date.now(),
  consecutiveFailedHours = 0,
  lastSubrequestCount = null,
  sliding168hSlots = null,
  targetSlots = TARGET_168H_SLOTS,
  failureClassification = null,
} = {}) {
  const latestMs = typeof latestSlotKey === "string" ? Date.parse(latestSlotKey) : NaN;
  const ageMs = Number.isFinite(latestMs) ? Math.max(0, nowMs - latestMs) : Infinity;
  const stalled = ageMs > SLOT_STALL_THRESHOLD_MS;
  const earlyExit =
    consecutiveFailedHours >= 1 &&
    lastSubrequestCount !== null &&
    lastSubrequestCount <= 1;
  const windowAtRisk =
    typeof sliding168hSlots === "number" && sliding168hSlots < targetSlots;

  let status = "HEALTHY";
  if (earlyExit) {
    status = "DEGRADED_EARLY_EXIT";
  } else if (stalled) {
    status = "STALLED";
  } else if (windowAtRisk) {
    status = "WINDOW_AT_RISK";
  }

  return {
    status,
    healthy: status === "HEALTHY",
    latestSlotKey: latestSlotKey ?? null,
    ageMinutes: Number.isFinite(ageMs) ? Math.floor(ageMs / 60000) : null,
    consecutiveFailedHours,
    lastSubrequestCount,
    sliding168hSlots,
    targetSlots,
    earlyExitDetected: earlyExit,
    ownerActionRequired: earlyExit || (stalled && consecutiveFailedHours >= 2),
    failureCode: failureClassification?.code ?? (earlyExit ? "early_exit_subrequest_1" : null),
    failureSummary:
      failureClassification?.summary ??
      (earlyExit
        ? `Cron exited after ${lastSubrequestCount} subrequest(s) for ${consecutiveFailedHours} consecutive hour(s).`
        : null),
  };
}

/**
 * Builds a schema-valid payload for public.brain_tunnel_ingests when escalation is warranted.
 */
export function buildTunnelAlertIngest(
  health,
  { correlationId, nowIso = new Date().toISOString() } = {}
) {
  if (!health || typeof health !== "object") {
    throw new TypeError("health object is required");
  }
  if (!correlationId || typeof correlationId !== "string") {
    throw new TypeError("correlationId string is required");
  }
  if (health.healthy) {
    return null;
  }
  const dayTag = nowIso.slice(0, 10).replace(/-/g, "");
  const code = health.failureCode || health.status.toLowerCase();
  const idempotencyKey = `sched-alert-${code}-${dayTag}`.slice(0, 120);

  return {
    idempotency_key: idempotencyKey,
    correlation_id: correlationId,
    source: "cloudflare-graphql+neon-preflight",
    channel: "scheduler_preflight",
    event_type: "scheduler.health.alert",
    source_id: `ultron-edge-shield:17 * * * *:${health.latestSlotKey || "unknown"}`,
    authority: "live_provider",
    authority_rank: 3,
    risk_tier: health.ownerActionRequired ? "tier3_privileged" : "tier2_runtime",
    lane: health.ownerActionRequired ? "owner_escalation" : "runtime_monitor",
    status: health.ownerActionRequired ? "BLOCKED_OWNER" : "DISCOVERED",
    estimated_cost_usd: 0,
    estimated_bw_mb: 0,
    payload: {
      health_status: health.status,
      latest_slot_key: health.latestSlotKey,
      age_minutes: health.ageMinutes,
      consecutive_failed_hours: health.consecutiveFailedHours,
      last_subrequest_count: health.lastSubrequestCount,
      sliding_168h_slots: health.sliding168hSlots,
      failure_code: health.failureCode,
      failure_summary: health.failureSummary,
      evaluated_at_utc: nowIso,
    },
  };
}
