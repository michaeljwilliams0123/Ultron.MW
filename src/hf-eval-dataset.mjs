/** Fail-closed loader and verifier for the Ultron Hugging Face evaluation dataset.
 * Evaluation-only integration: $0 paid budget, no auto-promotion, no write path.
 */
import { createHash } from 'node:crypto';

export const ALLOWED_HF_EVAL_DATASET = 'TheMahoragaWilliams/ultron-mw-eval-lab';
export const DEFAULT_PARITY_RECEIPT_PATH = 'parity/2026-12-19-hatchable-neon-parity.json';
const SHA40 = /^[a-f0-9]{40}$/;
const SAFE_PATH = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/;
const SAFE_REF = /^[A-Za-z0-9._-]+$/;

export function buildDatasetResolveUrl({
  datasetRepo = ALLOWED_HF_EVAL_DATASET,
  path = DEFAULT_PARITY_RECEIPT_PATH,
  revision = 'main',
} = {}) {
  if (datasetRepo !== ALLOWED_HF_EVAL_DATASET) {
    throw new Error('hf-eval-dataset-not-allowlisted');
  }
  if (!SAFE_PATH.test(path) || path.includes('..') || path.includes('//')) {
    throw new Error('hf-eval-invalid-dataset-path');
  }
  if (!SAFE_REF.test(revision) || revision.includes('..')) {
    throw new Error('hf-eval-invalid-revision');
  }
  const encodedPath = path.split('/').map(encodeURIComponent).join('/');
  return `https://huggingface.co/datasets/${datasetRepo}/resolve/${encodeURIComponent(revision)}/${encodedPath}`;
}

export function validateParityReceipt(receipt) {
  if (!receipt || typeof receipt !== 'object') {
    throw new Error('hf-eval-invalid-receipt');
  }
  if (receipt.schema !== 'ultron.parity-receipt.v1') {
    throw new Error('hf-eval-unsupported-schema');
  }
  if (receipt.paidBudgetCents !== 0) {
    throw new Error('hf-eval-nonzero-paid-budget');
  }
  if (!SHA40.test(receipt.github?.mainSha || '')) {
    throw new Error('hf-eval-invalid-main-sha');
  }
  if (receipt.source?.runtimeControlPaused !== true) {
    throw new Error('hf-eval-source-not-paused');
  }
  if (receipt.target?.rollbackUntouched !== true) {
    throw new Error('hf-eval-rollback-not-protected');
  }
  const counts = receipt.exactCutoverCounts;
  if (!counts || typeof counts !== 'object' || Object.keys(counts).length === 0) {
    throw new Error('hf-eval-missing-counts');
  }

  const normalizedCounts = {};
  for (const table of Object.keys(counts).sort()) {
    const entry = counts[table];
    if (
      !entry ||
      !Number.isSafeInteger(entry.hatchable) ||
      !Number.isSafeInteger(entry.neon) ||
      !Number.isSafeInteger(entry.delta) ||
      entry.hatchable < 0 ||
      entry.neon < 0
    ) {
      throw new Error(`hf-eval-invalid-table-entry:${table}`);
    }
    const computedDelta = entry.hatchable - entry.neon;
    if (entry.delta !== 0 || computedDelta !== 0) {
      throw new Error(`hf-eval-parity-delta-detected:${table}`);
    }
    normalizedCounts[table] = {
      hatchable: entry.hatchable,
      neon: entry.neon,
      delta: 0,
    };
  }

  const canonical = {
    schema: receipt.schema,
    observedAt: String(receipt.observedAt || ''),
    mainSha: receipt.github.mainSha,
    sourceProjectId: String(receipt.source?.projectId || ''),
    targetProjectId: String(receipt.target?.projectId || ''),
    targetBranchId: String(receipt.target?.branchId || ''),
    rollbackBranchId: String(receipt.target?.rollbackBranchId || ''),
    paidBudgetCents: 0,
    tableCount: Object.keys(normalizedCounts).length,
    exactCutoverCounts: normalizedCounts,
  };
  const digest = createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
  return Object.freeze({
    ...canonical,
    datasetRepo: ALLOWED_HF_EVAL_DATASET,
    digest,
    verifiedZeroDelta: true,
    autoPromotion: false,
  });
}

export async function fetchParityReceipt({
  datasetRepo = ALLOWED_HF_EVAL_DATASET,
  path = DEFAULT_PARITY_RECEIPT_PATH,
  revision = 'main',
  token,
  fetchImpl = globalThis.fetch,
  timeoutMs = 10_000,
} = {}) {
  const url = buildDatasetResolveUrl({ datasetRepo, path, revision });
  if (typeof fetchImpl !== 'function') {
    throw new Error('hf-eval-fetch-unavailable');
  }
  const headers = { Accept: 'application/json' };
  if (typeof token === 'string' && token.length > 0) {
    headers.Authorization = `Bearer ${token}`;
  }
  const response = await fetchImpl(url, {
    method: 'GET',
    headers,
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response?.ok) {
    throw new Error(`hf-eval-fetch-failed:${response?.status ?? 'unknown'}`);
  }
  const payload = await response.json();
  return validateParityReceipt(payload);
}
