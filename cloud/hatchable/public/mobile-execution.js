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
        setStatus(releaseEl, 'Sign-in required', 'unavailable');
        setStatus(councilEl, 'Outstanding', 'outstanding');
        setStatus(autonomyEl, 'Sign-in required', 'unavailable');
        setStatus(flagEl, 'Disabled', 'disabled');
        if (noteEl) noteEl.textContent = 'Owner sign-in required before reading release readiness. No live execution is enabled.';
        return;
      }

      if (proof.ok && proof.data?.deployment?.verified === true) {
        setStatus(releaseEl, 'Verified', 'verified');
      } else if (proof.ok) {
        setStatus(releaseEl, 'Unverified', 'outstanding');
      } else {
        setStatus(releaseEl, 'Unavailable', 'unavailable');
      }

      if (proof.ok && proof.data?.council?.verified === true) {
        setStatus(councilEl, 'Verified', 'verified');
      } else {
        setStatus(councilEl, 'Outstanding', 'outstanding');
      }

      const profile = auto.data?.profile;
      if (auto.ok && auto.data?.ok === true && profile && profile.paused === false && profile.maxPaidCents === 0) {
        setStatus(autonomyEl, `Valid · v${profile.version ?? '?'} ($0 cap)`, 'verified');
      } else if (auto.ok && profile?.paused === true) {
        setStatus(autonomyEl, 'Paused', 'outstanding');
      } else {
        setStatus(autonomyEl, 'Unavailable', 'unavailable');
      }

      // Production mobile execution flag remains Disabled unless explicitly enabled server-side.
      setStatus(flagEl, 'Disabled', 'disabled');
      if (noteEl) {
        noteEl.textContent = 'Readiness checked (read-only). Mobile feature flag remains Disabled until Council acceptance and owner enablement.';
      }
    } catch {
      setStatus(releaseEl, 'Unavailable', 'unavailable');
      setStatus(autonomyEl, 'Unavailable', 'unavailable');
      if (noteEl) noteEl.textContent = 'Could not read readiness endpoints. No live execution was attempted.';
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
