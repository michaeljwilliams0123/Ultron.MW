(() => {
  'use strict';
  const STATES = [
    'requested',
    'admitted',
    'running',
    'provider-acknowledged',
    'verified',
    'reconcile-required',
    'failed',
  ];

  function classifyExecutionState(receipt) {
    if (!receipt || typeof receipt !== 'object') return 'requested';
    const raw = String(receipt.state || '').toLowerCase();
    const readback = String(receipt.providerReadbackStatus || '').toLowerCase();
    if (raw === 'completed') {
      return readback === 'matched' ? 'verified' : 'provider-acknowledged';
    }
    if (raw === 'provider_acknowledged' || raw === 'provider-acknowledged') {
      return readback === 'matched' ? 'verified' : 'provider-acknowledged';
    }
    if (raw === 'reconcile_required' || raw === 'reconcile-required' || raw === 'completion_uncertain') {
      return 'reconcile-required';
    }
    if (raw === 'in_flight' || raw === 'running') return 'running';
    if (raw === 'reserved' || raw === 'admitted') return 'admitted';
    if (raw === 'failed' || raw === 'denied' || raw === 'denied_no_effect') return 'failed';
    return 'requested';
  }

  const byId = (id) => document.getElementById(id);
  const refreshBtn = byId('evidence-refresh');
  const statusEl = byId('evidence-status');
  const stateEl = byId('evidence-lifecycle-state');
  const sourceShaEl = byId('evidence-source-sha');
  const commitShaEl = byId('evidence-commit-sha');
  const keyEl = byId('evidence-idempotency-key');
  const readbackEl = byId('evidence-readback-status');
  const digestEl = byId('evidence-receipt-digest');
  const auditEl = byId('evidence-audit-id');
  const observedEl = byId('evidence-observed-at');
  let busy = false;

  function renderStatePills(activeState) {
    for (const st of STATES) {
      const pill = byId('evidence-pill-' + st);
      if (pill) pill.dataset.active = activeState === st ? 'true' : 'false';
    }
  }

  function clearEvidenceFields() {
    renderStatePills(null);
    if (sourceShaEl) sourceShaEl.textContent = 'Not recorded';
    if (commitShaEl) commitShaEl.textContent = 'Not recorded';
    if (keyEl) keyEl.textContent = 'Not recorded';
    if (readbackEl) readbackEl.textContent = 'Not verified';
    if (digestEl) digestEl.textContent = 'Not recorded';
    if (auditEl) auditEl.textContent = 'Not recorded';
    if (observedEl) observedEl.textContent = 'Not recorded';
  }

  async function readJson(path) {
    const res = await fetch(path, {
      method: 'GET',
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { Accept: 'application/json' },
    });
    let data = null;
    let parseError = false;
    try {
      data = await res.json();
    } catch {
      parseError = true;
    }
    return { ok: res.ok && !parseError, status: res.status, parseError, data };
  }

  async function inspectEvidence() {
    if (busy) return;
    busy = true;
    if (refreshBtn) refreshBtn.disabled = true;
    if (statusEl) statusEl.textContent = 'Reading historical completed branch receipt (read-only)…';
    try {
      const canary = await readJson('/api/brain/github-branch-canary');

      if (canary.status === 401 || canary.status === 403) {
        clearEvidenceFields();
        if (stateEl) stateEl.textContent = 'Owner sign-in required';
        if (statusEl) statusEl.textContent = 'Owner authorization required to inspect historical branch receipts.';
        return;
      }

      if (!canary.ok || canary.parseError || !canary.data || typeof canary.data !== 'object' || canary.data.ok !== true) {
        clearEvidenceFields();
        if (stateEl) stateEl.textContent = canary.parseError ? 'Unavailable (malformed response)' : `Unavailable (HTTP ${canary.status})`;
        if (statusEl) statusEl.textContent = 'Receipt endpoint unavailable or returned malformed data. Stale evidence cleared; no absent or verified state inferred.';
        return;
      }

      const receipt = canary.data.receipt;
      if (Object.prototype.hasOwnProperty.call(canary.data, 'receipt') && receipt === null) {
        clearEvidenceFields();
        if (stateEl) stateEl.textContent = 'No historical completed receipt recorded';
        if (statusEl) statusEl.textContent = 'Endpoint confirmed no historical completed branch receipt is recorded yet.';
        return;
      }

      // This endpoint exposes completed historical receipts only.
      // A matched readback requires the durable audit digest and audit identifier.
      const hasAudit = /^[a-f0-9]{64}$/.test(receipt?.receiptDigest || '') &&
        /^[1-9][0-9]*$/.test(String(receipt?.auditId ?? ''));
      if (!receipt || typeof receipt !== 'object' || Array.isArray(receipt) ||
          receipt.state !== 'completed' || !/^[a-f0-9]{40}$/.test(receipt.commitSha || '') ||
          typeof receipt.idempotencyKey !== 'string' || !receipt.idempotencyKey ||
          !['matched', 'unverified'].includes(receipt.providerReadbackStatus) ||
          (receipt.providerReadbackStatus === 'matched' && !hasAudit)) {
        clearEvidenceFields();
        if (stateEl) stateEl.textContent = 'Unavailable (malformed receipt)';
        if (statusEl) statusEl.textContent = 'Historical receipt failed its evidence contract. No absent or verified state inferred.';
        return;
      }

      const classified = classifyExecutionState(receipt);
      renderStatePills(classified);
      if (stateEl) stateEl.textContent = classified;
      if (sourceShaEl) sourceShaEl.textContent = receipt.sourceSha || 'Not recorded';
      if (commitShaEl) commitShaEl.textContent = receipt.commitSha || 'Not recorded';
      if (keyEl) keyEl.textContent = receipt.idempotencyKey || 'Not recorded';
      if (readbackEl) readbackEl.textContent = receipt.providerReadbackStatus || 'Not verified';
      if (digestEl) digestEl.textContent = hasAudit ? receipt.receiptDigest : 'Not recorded';
      if (auditEl) auditEl.textContent = hasAudit ? String(receipt.auditId) : 'Not recorded';
      if (observedEl) observedEl.textContent = receipt.updatedAt || 'Not recorded';
      if (statusEl) {
        statusEl.textContent = classified === 'verified'
          ? 'Historical completed receipt independently verified with matched provider readback. Does not establish live or mobile execution.'
          : 'Historical receipt state: ' + classified + '. Missing or unmatched provider readback is never promoted to verified.';
      }
    } catch {
      clearEvidenceFields();
      if (stateEl) stateEl.textContent = 'Unavailable';
      if (statusEl) statusEl.textContent = 'Could not read historical branch receipt. Stale evidence cleared; no verified state inferred.';
    } finally {
      busy = false;
      if (refreshBtn) refreshBtn.disabled = false;
    }
  }

  refreshBtn?.addEventListener('click', () => void inspectEvidence());
  if (typeof globalThis === 'object') {
    globalThis.__ultronClassifyEvidenceState = classifyExecutionState;
  }
})();
