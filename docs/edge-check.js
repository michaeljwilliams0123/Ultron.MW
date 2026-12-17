(() => {
  async function checkEdge() {
    const button = document.getElementById('edge-check');
    const output = document.getElementById('edge-result');
    if (!button || !output || button.disabled) return;
    button.disabled = true;
    output.textContent = 'Checking Cloudflare…';
    try {
      const response = await fetch('https://ultron-edge-shield.mahoraga-mjw0123.workers.dev/__ultron/health', {
        credentials: 'omit', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(5000)
      });
      if (!response.ok) throw Error();
      const data = await response.json();
      if (data?.ok !== true || data.service !== 'ultron-edge-shield' ||
          typeof data.ts !== 'string' || !Number.isFinite(Date.parse(data.ts))) throw Error();
      output.textContent = 'Edge responded at ' + new Date(data.ts).toISOString() +
        (typeof data.versionId === 'string' ? ' · Version ' + data.versionId : '');
    } catch {
      output.textContent = 'Could not verify Cloudflare. Check the direct status link.';
    } finally { button.disabled = false; }
  }
  document.getElementById('edge-check')?.addEventListener('click', checkEdge);
})();
