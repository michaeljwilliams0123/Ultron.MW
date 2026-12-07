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
  const shaEl = byId('evidence-source-sha');
  const keyEl = byId('evidence-idempotency-key');
  const readbackEl = byId('evidence-readback-status');
  let busy = false;

  function renderStatePills(activeState) {
    for (const st of STATES) {
      const pill = byId('evidence-pill-' + st);
      if (pill) pill.dataset.active = activeState === st ? 'true' : 'false';
    }
  }

  async function readJson(path) {
    const res = await fetch(path, {
      method: 'GET',
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { Accept: 'application/json' },
    });
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, data };
  }

  async function inspectEvidence() {
    if (busy) return;
    busy = true;
    if (refreshBtn) refreshBtn.disabled = true;
    if (statusEl) statusEl.textContent = 'Reading persisted execution receipts (read-only)…';
    try {
      const [canary, connect] = await Promise.all([
        readJson('/api/brain/github-branch-canary'),
        readJson('/api/brain/connectivity'),
      ]);

      if (canary.status === 401 || canary.status === 403 || connect.status === 401 || connect.status === 403) {
        renderStatePills(null);
        if (stateEl) stateEl.textContent = 'Owner sign-in required';
        if (statusEl) statusEl.textContent = 'Owner authorization required to inspect execution receipts.';
        return;
      }

      const receipt = canary.ok ? canary.data?.receipt : null;
      const mainSha = connect.ok ? connect.data?.github?.mainSha : null;

      if (!receipt) {
        renderStatePills(null);
        if (stateEl) stateEl.textContent = 'No persisted receipt recorded';
        if (shaEl) shaEl.textContent = mainSha || 'Not recorded';
        if (keyEl) keyEl.textContent = 'Not recorded';
        if (readbackEl) readbackEl.textContent = 'Not verified';
        if (statusEl) statusEl.textContent = 'No branch execution receipt recorded yet; missing proof is never labeled verified.';
        return;
      }

      const classified = classifyExecutionState(receipt);
      renderStatePills(classified);
      if (stateEl) stateEl.textContent = classified;
      if (shaEl) shaEl.textContent = receipt.commitSha || receipt.sourceSha || mainSha || 'Not recorded';
      if (keyEl) keyEl.textContent = receipt.idempotencyKey || 'Not recorded';
      if (readbackEl) readbackEl.textContent = receipt.providerReadbackStatus || 'Not verified';
      if (statusEl) {
        statusEl.textContent = classified === 'verified'
          ? 'Receipt independently verified with matched provider readback.'
          : 'Lifecycle state: ' + classified + '. Missing or unmatched provider readback is never promoted to verified.';
      }
    } catch {
      renderStatePills(null);
      if (stateEl) stateEl.textContent = 'Unavailable';
      if (statusEl) statusEl.textContent = 'Could not read execution receipts. No verified state inferred.';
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
