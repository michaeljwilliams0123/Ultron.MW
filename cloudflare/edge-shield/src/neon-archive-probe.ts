// Fixed, non-authoritative connectivity witness. No user SQL or credentials in output.
type Binding = { connectionString: string };
type ProbeClient = { query(sql: string): Promise<{rows: unknown[]}>; end(): Promise<void> };
type Open = (connectionString: string) => Promise<ProbeClient>;
const expectedDigest = '936fa6721e0ca618032926d5ffae6bec054018d767f66d732d48794b0401ca70';
const query = "SELECT count(*)::text AS records, CASE WHEN bool_and((source_record_sha256=encode(sha256(convert_to(source_record::text,'UTF8')),'hex') AND source_record->>'id'=source_event_id::text) IS TRUE) THEN encode(sha256(convert_to(string_agg(source_record_sha256, ',' ORDER BY source_event_id), 'UTF8')), 'hex') ELSE NULL END AS digest FROM migration_archive.fast_track_event_inventory";
const failure = Object.freeze({ok:false,scope:'migration-archive',authoritative:false});
export async function probeNeonArchive(binding: Binding | undefined, open: Open) {

  let client: ProbeClient | undefined;
  let verified = false;
  try {
    const connectionString = binding?.connectionString;
    if (typeof connectionString !== 'string' || !connectionString.trim()) return failure;
    client = await open(connectionString);
    const {rows} = await client.query(query);
    const row = rows[0] as {records?:unknown;digest?:unknown} | undefined;
    verified = rows.length === 1 && row?.records === '303' && row.digest === expectedDigest;
  } catch {
    verified = false;
  } finally {
    if (client) {
      try { await client.end(); } catch { verified = false; }
    }
  }
  return verified ? {ok:true,scope:'migration-archive',records:303,authoritative:false} : failure;
}
