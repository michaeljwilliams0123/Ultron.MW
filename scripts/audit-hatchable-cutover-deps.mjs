#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const MAPPED_SDK_PRIMITIVES = Object.freeze([
  'api',
  'browser',
  'config',
  'db',
  'events',
  'scheduler',
  'storage',
  'webhooks',
]);

export const SDK_CUTOVER_TARGETS = Object.freeze({
  db: 'Cloudflare Hyperdrive / external PostgreSQL pool (single authoritative ledger)',
  config: 'Cloudflare Workers Secrets / Environment Bindings',
  events: 'Cloudflare Durable Object WebSocket / SSE or polling readback',
  api: 'Outbound fetch() with Workers Secrets OAuth/API-key bindings',
  scheduler: 'Cloudflare Cron Triggers + Durable Object / Workflows',
  webhooks: 'Web Crypto API (crypto.subtle) HMAC-SHA256 verification in Worker',
  storage: 'Cloudflare R2 bucket binding',
  browser: 'Unused in run.js; remove or route via external authorized browser bridge',
});

const HATCHABLE_IMPORT_RE = /import\s*\{([^}]+)\}\s*from\s*['"]hatchable['"]/g;
const MEMBER_HANDLE_RE = /\breq\.member\??\.handle\b/;
const HATCHABLE_HOST_RE = /\bultron-mw-cloud\.hatchable\.site\b/;
const RP_ID_RE = /\b(?:rpId|RP_ID|RP|rp)\b/;

function walkFiles(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(full, out);
    } else if (entry.isFile()) {
      out.push(full);
    }
  }
  return out;
}

export function parseHatchableImports(source) {
  const primitives = new Set();
  for (const match of source.matchAll(HATCHABLE_IMPORT_RE)) {
    const specifiers = match[1].split(',');
    for (const raw of specifiers) {
      const cleaned = raw.trim().split(/\s+as\s+/)[0]?.trim();
      if (cleaned) primitives.add(cleaned);
    }
  }
  return [...primitives].sort();
}

export function scanHatchableRoot(rootDir) {
  if (!fs.existsSync(rootDir) || !fs.statSync(rootDir).isDirectory()) {
    throw new Error('Hatchable source root is missing or not a directory');
  }
  const files = walkFiles(rootDir).sort();
  const sdkImports = [];
  const memberAuthRoutes = [];
  const hostReferences = [];
  const unmappedPrimitives = new Set();

  for (const absPath of files) {
    const relPath = path.relative(rootDir, absPath).split(path.sep).join('/');
    if (!/\.(?:js|mjs|html|md|txt|xml|json)$/i.test(relPath) && !relPath.startsWith('public/.well-known/')) {
      continue;
    }
    const content = fs.readFileSync(absPath, 'utf8');
    const primitives = parseHatchableImports(content);
    if (primitives.length > 0) {
      sdkImports.push({ path: relPath, primitives });
      for (const p of primitives) {
        if (!MAPPED_SDK_PRIMITIVES.includes(p)) {
          unmappedPrimitives.add(p);
        }
      }
    }
    if (MEMBER_HANDLE_RE.test(content)) {
      memberAuthRoutes.push(relPath);
    }
    if (HATCHABLE_HOST_RE.test(content)) {
      hostReferences.push({
        path: relPath,
        hasRpIdContext: RP_ID_RE.test(content),
      });
    }
  }

  const primitiveCounts = Object.fromEntries(MAPPED_SDK_PRIMITIVES.map((p) => [p, 0]));
  for (const entry of sdkImports) {
    for (const p of entry.primitives) {
      primitiveCounts[p] = (primitiveCounts[p] || 0) + 1;
    }
  }

  return {
    sdkImportFileCount: sdkImports.length,
    sdkImports,
    primitiveCounts,
    unmappedPrimitives: [...unmappedPrimitives].sort(),
    memberAuthRouteCount: memberAuthRoutes.length,
    memberAuthRoutes,
    hostReferenceCount: hostReferences.length,
    hostReferences,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const rootDir = path.resolve(process.argv[2] || 'cloud/hatchable');
  const report = scanHatchableRoot(rootDir);
  console.log(JSON.stringify(report, null, 2));
  if (report.unmappedPrimitives.length > 0) {
    console.error(`Unmapped hatchable SDK primitives: ${report.unmappedPrimitives.join(', ')}`);
    process.exit(1);
  }
}
