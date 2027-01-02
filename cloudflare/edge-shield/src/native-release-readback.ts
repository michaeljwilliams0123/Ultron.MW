import type { Env } from "./lib";
import { readSchedulerMain } from "./scheduler-github";

type Receipt = { id: string; source_sha: string; artifact_digest: string; created_at: string };
type Evidence = Pick<Env, "EDGE_VERSION" | "NEON_ARCHIVE" | "GITHUB_TOKEN" | "GITHUB_REPO">;
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const sha = /^[0-9a-f]{40}$/;
const digest = /^sha256:[0-9a-f]{64}$/;
const receiptMaxAgeMs = 7 * 24 * 60 * 60 * 1000;

export async function nativeReleaseTag(sourceSha: string, artifactDigest: string): Promise<string> {
  if (!sha.test(sourceSha) || !digest.test(artifactDigest)) throw Error("invalid-native-release-identity");
  const bytes = new TextEncoder().encode(sourceSha + "\n" + artifactDigest);
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  const hex = Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, "0")).join("");
  return "ultron-main-" + hex;
}

async function readReceipt(connection: string, target: string): Promise<Receipt | undefined> {
  const { Client } = await import("pg");
  const client = new Client({ connectionString: connection, connectionTimeoutMillis: 4000,
    statement_timeout: 4000, query_timeout: 5000 });
  try {
    await client.connect();
    const result = await client.query<Receipt>(
      "SELECT id::text, source_sha, artifact_digest, created_at::text " +
      "FROM migration_archive.edge_release_receipts " +
      "WHERE target = $1 ORDER BY id DESC LIMIT 1", [target]);
    return result.rows[0];
  } finally {
    await client.end();
  }
}

// This observation compares independent source and database records. It never issues a release grant.
export async function observeNativeRelease(env: Evidence, requestedSha?: string,
  readMain = readSchedulerMain, read = readReceipt) {
  const version = env.EDGE_VERSION?.id;
  const tag = env.EDGE_VERSION?.tag;
  const uploadedAt = env.EDGE_VERSION?.timestamp;
  if (!version || !uuid.test(version) || typeof tag !== "string" || !tag
      || typeof uploadedAt !== "string" || !Number.isFinite(Date.parse(uploadedAt))
      || !env.NEON_ARCHIVE?.connectionString)
    return { status: "held", reason: "release-readback-unconfigured" };
  const main = await readMain(env);
  if (!main.ok) return { status: "held", reason: "current-main-unavailable" };
  if (requestedSha && requestedSha !== main.mainSha)
    return { status: "superseded-event", commitSha: main.mainSha };
  const target = "cf-edge-shield-" + version;
  let receipt;
  try {
    receipt = await read(env.NEON_ARCHIVE.connectionString, target);
  } catch {
    return { status: "held", reason: "neon-readback-unavailable", target, commitSha: main.mainSha };
  }
  if (!receipt || !/^[1-9][0-9]*$/.test(receipt.id) || !sha.test(receipt.source_sha)
      || !digest.test(receipt.artifact_digest))
    return { status: "blocked", reason: "matching-deployment-receipt-missing", target, commitSha: main.mainSha };
  if (receipt.source_sha !== main.mainSha)
    return { status: "blocked", reason: "receipt-source-mismatch", target, commitSha: main.mainSha,
      receiptSha: receipt.source_sha, receiptId: receipt.id, artifactDigest: receipt.artifact_digest };
  const createdAt = Date.parse(receipt.created_at);
  const observedAt = Date.now();
  if (!Number.isFinite(createdAt) || createdAt > observedAt || observedAt - createdAt > receiptMaxAgeMs)
    return { status: "blocked", reason: "receipt-timestamp-invalid", target, commitSha: main.mainSha,
      receiptSha: receipt.source_sha, receiptId: receipt.id, artifactDigest: receipt.artifact_digest };
  const expectedTag = await nativeReleaseTag(receipt.source_sha, receipt.artifact_digest);
  if (tag !== expectedTag)
    return { status: "blocked", reason: "release-version-tag-mismatch", target, commitSha: main.mainSha,
      receiptSha: receipt.source_sha, receiptId: receipt.id, artifactDigest: receipt.artifact_digest,
      version, uploadedAt, tag };
  return { status: "verified", reason: "exact-cloudflare-neon-release", target, commitSha: main.mainSha,
    receiptSha: receipt.source_sha, receiptId: receipt.id, artifactDigest: receipt.artifact_digest,
    version, uploadedAt, tag };
}
