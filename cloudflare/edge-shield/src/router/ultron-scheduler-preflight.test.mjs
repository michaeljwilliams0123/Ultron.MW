import test from "node:test";
import assert from "node:assert/strict";
import {
  EXPECTED_REPO_ID,
  EXPECTED_REPO_FULL_NAME,
  EXPECTED_DEFAULT_BRANCH,
  classifyReadFailure,
  evaluateSchedulerHealth,
  buildTunnelAlertIngest,
} from "./ultron-scheduler-preflight.mjs";

test("classifyReadFailure identifies 401/403 as token_auth_failed requiring owner action", () => {
  for (const status of [401, 403]) {
    const res = classifyReadFailure({ status });
    assert.equal(res.code, "token_auth_failed");
    assert.equal(res.retryable, false);
    assert.equal(res.ownerActionRequired, true);
    assert.match(res.summary, /GITHUB_TOKEN/);
  }
});

test("classifyReadFailure distinguishes 404, 429, 502, and redirect", () => {
  assert.equal(classifyReadFailure({ status: 404 }).code, "repo_not_found_or_inaccessible");
  assert.equal(classifyReadFailure({ status: 429 }).retryable, true);
  assert.equal(classifyReadFailure({ status: 502 }).code, "transient_upstream");
  assert.equal(classifyReadFailure({ status: 200, redirected: true }).code, "redirect_rejected");
});

test("classifyReadFailure validates exact GitHub repo metadata on HTTP 200", () => {
  const ok = classifyReadFailure({
    status: 200,
    metadata: {
      id: EXPECTED_REPO_ID,
      full_name: EXPECTED_REPO_FULL_NAME,
      private: true,
      default_branch: EXPECTED_DEFAULT_BRANCH,
    },
  });
  assert.equal(ok.code, "ok");
  assert.equal(ok.ownerActionRequired, false);

  const bad = classifyReadFailure({
    status: 200,
    metadata: {
      id: 999,
      full_name: EXPECTED_REPO_FULL_NAME,
      private: true,
      default_branch: EXPECTED_DEFAULT_BRANCH,
    },
  });
  assert.equal(bad.code, "repo_metadata_mismatch");
  assert.equal(bad.ownerActionRequired, true);
});

test("evaluateSchedulerHealth reproduces 2026-12-28 23-hour subrequest-#1 stall", () => {
  const nowMs = Date.parse("2026-12-28T23:27:00Z");
  const health = evaluateSchedulerHealth({
    latestSlotKey: "2026-12-27T18:00Z",
    nowMs,
    consecutiveFailedHours: 23,
    lastSubrequestCount: 1,
    sliding168hSlots: 138,
    failureClassification: classifyReadFailure({ status: 401 }),
  });

  assert.equal(health.status, "DEGRADED_EARLY_EXIT");
  assert.equal(health.healthy, false);
  assert.equal(health.earlyExitDetected, true);
  assert.equal(health.ownerActionRequired, true);
  assert.equal(health.failureCode, "token_auth_failed");
});

test("evaluateSchedulerHealth reports HEALTHY when slot is fresh and full 168h window met", () => {
  const nowMs = Date.parse("2026-12-28T23:30:00Z");
  const health = evaluateSchedulerHealth({
    latestSlotKey: "2026-12-28T23:00Z",
    nowMs,
    consecutiveFailedHours: 0,
    lastSubrequestCount: 6,
    sliding168hSlots: 168,
  });

  assert.equal(health.status, "HEALTHY");
  assert.equal(health.healthy, true);
  assert.equal(health.ownerActionRequired, false);
  assert.equal(buildTunnelAlertIngest(health, { correlationId: "corr-ok" }), null);
});

test("buildTunnelAlertIngest produces schema-valid Neon brain_tunnel_ingests row", () => {
  const nowIso = "2026-12-28T23:33:00Z";
  const health = evaluateSchedulerHealth({
    latestSlotKey: "2026-12-27T18:00Z",
    nowMs: Date.parse(nowIso),
    consecutiveFailedHours: 23,
    lastSubrequestCount: 1,
    sliding168hSlots: 138,
    failureClassification: classifyReadFailure({ status: 401 }),
  });

  const row = buildTunnelAlertIngest(health, {
    correlationId: "corr-preflight-test-20261228",
    nowIso,
  });

  assert.equal(row.idempotency_key, "sched-alert-token_auth_failed-20261228");
  assert.equal(row.authority, "live_provider");
  assert.equal(row.authority_rank, 3);
  assert.equal(row.risk_tier, "tier3_privileged");
  assert.equal(row.lane, "owner_escalation");
  assert.equal(row.status, "BLOCKED_OWNER");
  assert.equal(row.estimated_cost_usd, 0);
  assert.equal(row.estimated_bw_mb, 0);
});
