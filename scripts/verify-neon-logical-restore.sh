#!/usr/bin/env bash
# Logical pg_dump -> pg_restore parity verifier for Issue #757.
# Source DB is read-only (pg_dump only). Target DB must be an isolated scratch DB/branch.
#
# Required env (never printed):
#   SOURCE_DATABASE_URL   (Neon production branch br-damp-glade-ardsqhti / DB ultron)
#   TARGET_DATABASE_URL   (Isolated scratch Postgres DB or temporary Neon branch)
set -euo pipefail

if [[ -z "${SOURCE_DATABASE_URL:-}" || -z "${TARGET_DATABASE_URL:-}" ]]; then
  echo "ERROR: SOURCE_DATABASE_URL and TARGET_DATABASE_URL are required." >&2
  exit 2
fi

if [[ "${SOURCE_DATABASE_URL}" == "${TARGET_DATABASE_URL}" ]]; then
  echo "ERROR: Refusing to run when SOURCE_DATABASE_URL equals TARGET_DATABASE_URL." >&2
  exit 2
fi

TMP_DIR="$(mktemp -d)"
trap 'rm -rf "${TMP_DIR}"' EXIT

DUMP_FILE="${TMP_DIR}/ultron_public.dump"
SRC_COUNTS="${TMP_DIR}/source_counts.tsv"
DST_COUNTS="${TMP_DIR}/target_counts.tsv"

COUNT_SQL="SELECT table_name, (xpath('/row/cnt/text()', query_to_xml(format('SELECT count(*) AS cnt FROM %I.%I', table_schema, table_name), false, true, '')))[1]::text::int AS row_count FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY table_name ASC;"

echo "[1/4] Dumping public schema from source (read-only)..."
pg_dump --schema=public --format=custom --no-owner --no-privileges \
  --file="${DUMP_FILE}" "${SOURCE_DATABASE_URL}"

echo "[2/4] Restoring custom dump into isolated target..."
pg_restore --schema=public --clean --if-exists --no-owner --no-privileges \
  --dbname="${TARGET_DATABASE_URL}" "${DUMP_FILE}"

echo "[3/4] Collecting exact 70-table row counts from source and target..."
psql "${SOURCE_DATABASE_URL}" -At -F $'\t' -c "${COUNT_SQL}" > "${SRC_COUNTS}"
psql "${TARGET_DATABASE_URL}" -At -F $'\t' -c "${COUNT_SQL}" > "${DST_COUNTS}"

TABLE_COUNT="$(wc -l < "${SRC_COUNTS}" | tr -d ' ')"

echo "[4/4] Comparing source vs target row counts..."
if diff -u "${SRC_COUNTS}" "${DST_COUNTS}" > "${TMP_DIR}/diff.txt"; then
  DUMP_BYTES="$(wc -c < "${DUMP_FILE}" | tr -d ' ')"
  cat <<EOF
{
  "gate": "#757",
  "mode": "logical_pg_dump_pg_restore",
  "tables_checked": ${TABLE_COUNT},
  "drift_tables": 0,
  "dump_bytes": ${DUMP_BYTES},
  "pass": true,
  "timestamp": "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
}
EOF
else
  echo "PARITY MISMATCH DETECTED:" >&2
  cat "${TMP_DIR}/diff.txt" >&2
  exit 1
fi
