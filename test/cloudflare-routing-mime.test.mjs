import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks, stripTypeScriptTypes } from 'node:module';
import { readFileSync } from 'node:fs';

const root = new URL('../cloudflare/edge-shield/src/', import.meta.url).href;
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (context.parentURL?.startsWith(root)) {
      if (specifier === 'cloudflare:workers') {
        return { url: 'data:text/javascript,export class WorkflowEntrypoint {}', shortCircuit: true };
      }
      if (specifier.startsWith('.') && !/\.[cm]?[jt]s$/.test(specifier)) {
        return nextResolve(specifier + '.ts', context);
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.startsWith(root) && url.endsWith('.ts')) {
      return {
        format: 'module',
        source: stripTypeScriptTypes(readFileSync(new URL(url), 'utf8'), { mode: 'transform' }),
        shortCircuit: true,
      };
    }
    return nextLoad(url, context);
  },
});

let worker;
let unknownRouteResponse;
try {
  worker = (await import('../cloudflare/edge-shield/src/index.ts')).default;
  ({ unknownRouteResponse } = await import(
    '../cloudflare/edge-shield/src/routing-policy.ts'
  ));
} finally {
  hooks.deregister();
}

test('unknown routes return 404 without hitting origin', async () => {
  let outbound = 0;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    outbound++;
    throw new Error('unexpected origin fetch');
  };
  const env = { ENVIRONMENT: 'fixture', ORIGIN_LOCK_SECRET: 'test-secret', HATCHABLE_CORE_ORIGIN: 'https://origin.invalid' };
  const ctx = { waitUntil() {} };
  try {
    for (const path of [
      '/nonexistent-route-check',
      '/missing-page.html',
      '/unknown/nested/path',
      '/.well-known/unknown-protocol',
    ]) {
      for (const method of ['GET', 'HEAD']) {
        const res = await worker.fetch(new Request('https://example.invalid' + path, { method }), env, ctx);
        assert.equal(res.status, 404, `${method} ${path}`);
        assert.match(res.headers.get('content-type') || '', /^application\/json/);
        assert.equal(res.headers.get('cache-control'), 'no-store');
        assert.match(res.headers.get('x-robots-tag') || '', /noindex/);
        assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
        assert.equal(await res.text(), method === 'HEAD' ? '' : '{"error":"not_found"}');
      }
    }
    assert.equal(outbound, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('known workspace, public doc, and API routes are allowed through', () => {
  for (const path of [
    '/',
    '/index.html',
    '/council-room.html',
    '/workspace.html',
    '/workspace',
    '/agent-guide.html',
    '/AGENTS.md',
    '/agent-guide.md',
    '/glossary.md',
    '/sitemap.md',
    '/sitemap.xml',
    '/robots.txt',
    '/llms.txt',
    '/llms-full.txt',
    '/.well-known/oauth-protected-resource/mcp',
    '/api',
    '/api/brain/status-public',
    '/__hatchable/events.js',
    '/mcp',
    '/workspace-shell.css',
    '/core/capabilities.mjs',
  ]) {
    assert.equal(unknownRouteResponse(path, 'GET'), null, path);
  }
});
