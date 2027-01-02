import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { createTestHarness } from 'wrangler';

const prodConfig = fileURLToPath(new URL('../wrangler.toml', import.meta.url));

test('production wrangler.toml packages canonical UI via Workers Static Assets without origin hits', async () => {
  const originHits = [];
  const origin = createServer((req, res) => {
    originHits.push({ method: req.method, url: req.url });
    res.writeHead(200, {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
    });
    res.end(JSON.stringify({ proxied: true, method: req.method, path: req.url }));
  });
  origin.listen(0, '127.0.0.1');
  await once(origin, 'listening');

  const hyperdriveKey = 'CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_NEON_ARCHIVE';
  const previousConnection = process.env[hyperdriveKey];
  const writerKey = 'CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_NEON_CANARY_WRITER';
  const previousWriter = process.env[writerKey];
  const schedulerKey = 'CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_NEON_SCHEDULER_WRITER';
  const previousScheduler = process.env[schedulerKey];
  process.env[schedulerKey] = 'postgres://fixture:fixture@127.0.0.1:1/fixture';
  process.env[writerKey] = 'postgres://fixture:fixture@127.0.0.1:1/fixture';
  // Fixture only: static asset routes must never query the database.
  process.env[hyperdriveKey] = 'postgres://fixture:fixture@127.0.0.1:1/fixture';
  const server = createTestHarness();
  try {
    await server.update({
      workers: [
        {
          configPath: prodConfig,
          vars: {
            HATCHABLE_CORE_ORIGIN: 'http://127.0.0.1:' + origin.address().port,
          },
          secrets: {
            ORIGIN_LOCK_SECRET: 'runtime-test-fixture-only',
          },
        },
      ],
    });
    await server.listen();

    const staticRoutes = [
      '/',
      '/workspace',
      '/council-room',
      '/monitoring',
      '/connectors',
      '/release-owner',
      '/ultron-chat.js',
      '/core/cloud-status.mjs',
      '/vendor/fflate-0.8.2.min.js',
      '/favicon.svg',
    ];

    for (const route of staticRoutes) {
      const res = await server.fetch(route, { redirect: 'manual' });
      assert.equal(res.status, 200, route);
      assert.equal(res.headers.get('x-ultron-assets'), 'HIT', route);
      assert.equal(res.headers.get('x-content-type-options'), 'nosniff', route);
      assert.ok(res.headers.get('strict-transport-security'), route);
    }

    for (const [htmlPath, expectedLocation] of [
      ['/index.html', '/'],
      ['/workspace.html', '/workspace'],
    ]) {
      const res = await server.fetch(htmlPath, { redirect: 'manual' });
      assert.equal(res.status, 307, htmlPath);
      assert.equal(res.headers.get('location'), expectedLocation, htmlPath);
      assert.equal(res.headers.get('x-ultron-assets'), 'HIT', htmlPath);
    }

    for (const mdPath of ['/AGENTS.md', '/agent-guide.md', '/glossary.md', '/sitemap.md']) {
      const res = await server.fetch(mdPath, { redirect: 'manual' });
      assert.equal(res.status, 200, mdPath);
      assert.equal(res.headers.get('x-ultron-assets'), 'HIT', mdPath);
      assert.match(res.headers.get('content-type') ?? '', /^text\/markdown/i, mdPath);
    }

    for (const method of ['GET', 'HEAD']) {
      const res = await server.fetch(
        'https://87f05924-ultron-edge-shield.mahoraga-mjw0123.workers.dev/.well-known/oauth-protected-resource/mcp',
        { method, redirect: 'manual' },
      );
      assert.equal(res.status, 200, method + ' oauth-protected-resource');
      assert.equal(res.headers.get('x-ultron-assets'), null, method + ' oauth-protected-resource');
      assert.match(res.headers.get('content-type') ?? '', /^application\/json/i);
      assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
      assert.ok(res.headers.get('strict-transport-security'));
      if (method === 'GET') {
        const body = await res.json();
        assert.equal(
          body.resource,
          'http://87f05924-ultron-edge-shield.mahoraga-mjw0123.workers.dev/mcp',
        );
        assert.deepEqual(body.authorization_servers, [
          'https://hatchable.com/oauth/ultron-mw-cloud',
        ]);
      }
    }

    assert.equal(originHits.length, 0, 'static UI assets must not hit Hatchable origin');

    // Unknown and unsupported discovery routes still fail closed before ASSETS or origin.
    for (const denied of ['/missing-page.html', '/.well-known/ucp']) {
      const res = await server.fetch(denied, { redirect: 'manual' });
      assert.equal(res.status, 404, denied);
    }
    assert.equal(originHits.length, 0, 'denied routes must not hit origin');

    // Production rejects retired origin-backed routes before any outbound request.
    for (const [method, path] of [
      ['GET', '/api/brain/status-public'],
      ['GET', '/__hatchable/events.js'],
      ['GET', '/mcp'],
      ['POST', '/agent-guide.md'],
    ]) {
      const res = await server.fetch(path, { method, redirect: 'manual' });
      assert.equal(res.status, 410, method + ' ' + path);
      assert.equal(res.headers.get('x-ultron-assets'), null, method + ' ' + path);
      assert.equal(res.headers.get('cache-control'), 'no-store', method + ' ' + path);
      assert.deepEqual(await res.json(), { error: 'hatchable_runtime_retired' });
    }
    assert.equal(originHits.length, 0, 'retired routes must not hit origin');
  } finally {
    try {
      await server.close();
    } finally {
      if (previousConnection === undefined) delete process.env[hyperdriveKey];
      else process.env[hyperdriveKey] = previousConnection;
      if (previousWriter === undefined) delete process.env[writerKey];
      else process.env[writerKey] = previousWriter;
      if (previousScheduler === undefined) delete process.env[schedulerKey];
      else process.env[schedulerKey] = previousScheduler;
      await new Promise((resolve, reject) => origin.close((err) => (err ? reject(err) : resolve())));
    }
  }
});
