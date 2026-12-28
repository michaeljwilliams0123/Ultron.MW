import type { Env } from "./lib";
import { readSchedulerMain } from "./scheduler-github";

type Receipt = { id: string; source_sha: string; artifact_digest: string };
type Evidence = Pick<Env, "EDGE_VERSION" | "NEON_ARCHIVE" | "GITHUB_TOKEN" | "GITHUB_REPO">;
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;

async function readReceipt(connection: string, target: string): Promise<Receipt | undefined> {
  const { Client } = await import("pg");
  const client = new Client({ connectionString: connection, connectionTimeoutMillis: 4000,
    statement_timeout: 4000, query_timeout: 5000 });
  try {
    await client.connect();
    const result = await client.query<Receipt>(
      "SELECT id::text, source_sha, artifact_digest FROM migration_archive.edge_release_receipts " +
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
  if (!version || !uuid.test(version) || !env.NEON_ARCHIVE?.connectionString)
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
  if (!receipt || !/^[1-9][0-9]*$/.test(receipt.id) || !/^[0-9a-f]{40}$/.test(receipt.source_sha)
      || !/^sha256:[0-9a-f]{64}$/.test(receipt.artifact_digest))
    return { status: "blocked", reason: "matching-deployment-receipt-missing", target, commitSha: main.mainSha };
  return {
    status: "blocked",
    reason: receipt.source_sha === main.mainSha ? "independent-release-verification-required" : "receipt-source-mismatch",
    target, commitSha: main.mainSha, receiptSha: receipt.source_sha, receiptId: receipt.id,
    artifactDigest: receipt.artifact_digest
  };
}
