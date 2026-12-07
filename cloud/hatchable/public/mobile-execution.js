(() => {
  'use strict';
  const TOTAL_STEPS = 5;
  let currentStep = 1;
  let checking = false;

  const byId = (id) => document.getElementById(id);
  const indicator = byId('mobile-step-indicator');
  const prevBtn = byId('mobile-step-prev');
  const nextBtn = byId('mobile-step-next');
  const checkBtn = byId('mobile-check-readiness');
  const noteEl = byId('mobile-readiness-note');
  const releaseEl = byId('readiness-release-receipt');
  const flagEl = byId('readiness-mobile-flag');
  const councilEl = byId('readiness-council');
  const autonomyEl = byId('readiness-autonomy');

  const stepButtons = () => Array.from(document.querySelectorAll('[data-step-btn]'));
  const stepPanels = () => Array.from(document.querySelectorAll('[data-step-panel]'));

  function setStep(step) {
    const clamped = Math.max(1, Math.min(TOTAL_STEPS, Number(step) || 1));
    currentStep = clamped;
    if (indicator) indicator.textContent = `Step ${clamped} of ${TOTAL_STEPS}`;
    for (const btn of stepButtons()) {
      const n = Number(btn.dataset.stepBtn);
      if (n === clamped) btn.setAttribute('aria-current', 'step');
      else btn.removeAttribute('aria-current');
    }
    for (const panel of stepPanels()) {
      const n = Number(panel.dataset.stepPanel);
      panel.hidden = n !== clamped;
    }
    if (prevBtn) prevBtn.disabled = clamped <= 1;
    if (nextBtn) nextBtn.disabled = clamped >= TOTAL_STEPS;
  }

  function setStatus(el, text, state) {
    if (!el) return;
    el.textContent = text;
    el.dataset.state = state;
  }

  function clearStatuses(label, state) {
    setStatus(releaseEl, label, state);
    setStatus(flagEl, label, state);
    setStatus(councilEl, label, state);
    setStatus(autonomyEl, label, state);
  }

  function resolveMobileFlag(proofData, autoData) {
    const candidates = [
      proofData?.mobileFeatureFlag,
      proofData?.mobileBranchPasskeyEnabled,
      autoData?.mobileBranchPasskeyEnabled,
      autoData?.profile?.mobileBranchPasskeyEnabled,
    ];
    for (const val of candidates) {
      if (val === true || val === 'enabled' || val === 'true') {
        return ['Enabled', 'verified'];
      }
      if (val === false || val === 'disabled' || val === 'false') {
        return ['Disabled', 'disabled'];
      }
    }
    return ['Not checked (not reported by GET)', 'unknown'];
  }

  async function readJson(path) {
    const res = await fetch(path, {
      method: 'GET',
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { Accept: 'application/json' },
    });
    let data = {};
    let parseError = false;
    try {
      data = await res.json();
    } catch {
      parseError = true;
    }
    return { ok: res.ok && !parseError, status: res.status, parseError, data };
  }

  const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

  function hasReleaseEvidence(data) {
    return isRecord(data) && data.ok !== false && data.schema === 'ultron.release-proof.v1' &&
      isRecord(data.deployment) && typeof data.deployment.verified === 'boolean' &&
      isRecord(data.council) && typeof data.council.verified === 'boolean';
  }

  function hasAutonomyProfile(data) {
    return isRecord(data) && data.ok === true && isRecord(data.profile) &&
      typeof data.profile.paused === 'boolean' && data.profile.maxPaidCents === 0 &&
      Number.isSafeInteger(data.profile.version) && data.profile.version > 0;
  }

  async function checkReadiness() {
    if (checking) return;
    checking = true;
    if (checkBtn) checkBtn.disabled = true;
    if (noteEl) noteEl.textContent = 'Checking read-only release proof and autonomy profile…';
    try {
      const [proof, auto] = await Promise.all([
        readJson('/api/brain/release-proof'),
        readJson('/api/brain/autonomy'),
      ]);

      if (proof.status === 401 || proof.status === 403 || auto.status === 401 || auto.status === 403) {
        clearStatuses('Sign-in required', 'unavailable');
        if (noteEl) noteEl.textContent = 'Owner sign-in required before reading release readiness. No live execution is enabled.';
        return;
      }

      if (!proof.ok || !auto.ok || !hasReleaseEvidence(proof.data) || !hasAutonomyProfile(auto.data)) {
        clearStatuses('Unavailable', 'unavailable');
        if (noteEl) noteEl.textContent = 'Readiness endpoints returned an error or unreadable response. Stale statuses cleared.';
        return;
      }

      if (proof.data?.deployment?.verified === true) {
        setStatus(releaseEl, 'Verified', 'verified');
      } else {
        setStatus(releaseEl, 'Unverified', 'outstanding');
      }

      if (proof.data?.council?.verified === true) {
        setStatus(councilEl, 'Verified', 'verified');
      } else {
        setStatus(councilEl, 'Outstanding', 'outstanding');
      }

      const [flagLabel, flagState] = resolveMobileFlag(proof.data, auto.data);
      setStatus(flagEl, flagLabel, flagState);

      const { paused, version } = auto.data.profile;
      if (paused) {
        setStatus(autonomyEl, 'Paused', 'outstanding');
      } else {
        setStatus(autonomyEl, `Valid · v${version} ($0 cap)`, 'verified');
      }

      if (noteEl) {
        noteEl.textContent = 'Readiness checked (read-only). Preview only — no live execution is dispatched from this page.';
      }
    } catch {
      clearStatuses('Unavailable', 'unavailable');
      if (noteEl) noteEl.textContent = 'Could not read readiness endpoints. Stale statuses cleared; no live execution was attempted.';
    } finally {
      checking = false;
      if (checkBtn) checkBtn.disabled = false;
    }
  }

  for (const btn of stepButtons()) {
    btn.addEventListener('click', () => setStep(btn.dataset.stepBtn));
  }
  prevBtn?.addEventListener('click', () => setStep(currentStep - 1));
  nextBtn?.addEventListener('click', () => setStep(currentStep + 1));
  checkBtn?.addEventListener('click', () => void checkReadiness());

  setStep(1);
})();
