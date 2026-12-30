#!/usr/bin/env bash
# Run as a non-root user with PostgreSQL server and client binaries on PATH.
# Only trusted source archives are suitable. Use a direct, read-only connection.
set -euo pipefail
umask 077
: "${SOURCE_DATABASE_URL:?Set SOURCE_DATABASE_URL for the direct source}"
if [[ -n ${TARGET_DATABASE_URL:-} ]]; then
  echo 'External targets disabled. Scratch PostgreSQL is created locally.' >&2
  exit 2
fi
src=$SOURCE_DATABASE_URL
unset SOURCE_DATABASE_URL
for key in ${!PG@}; do unset "$key"; done
dir=$(mktemp -d /tmp/restore-757.XXXXXXXX)
cleanup() {
  if [[ -e "$dir/db/postmaster.pid" ]]; then
    pg_ctl -D "$dir/db" -m immediate -w stop >/dev/null || return 1
  fi
  rm -rf -- "$dir"
}
trap cleanup EXIT
trap 'exit 1' INT TERM HUP
password=$(openssl rand -hex 32)
initdb -U verifier -D "$dir/db" -A scram-sha-256 --pwfile=<(printf '%s\n' "$password") >/dev/null
port=$((49152 + RANDOM % 15000))
pg_ctl -D "$dir/db" -o "-k '' -h 127.0.0.1 -p $port" -l "$dir/log" -w start >/dev/null
target=(-h 127.0.0.1 -p "$port" -U verifier -d postgres)
cat > "$dir/count.sql" <<'SQL'
SET row_security=off;
SELECT format('SELECT %L, count(*) FROM public.%I',table_name,table_name)
FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE'
ORDER BY table_name COLLATE "C"
\gexec
SQL

# Keep the exporting transaction alive until both readers finish.
coproc HOLDER { psql -XqAt -v ON_ERROR_STOP=1 "$src"; }
pid=$HOLDER_PID
printf '%s\n' 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; SELECT pg_export_snapshot();' >&"${HOLDER[1]}"
read -r -t 30 snapshot <&"${HOLDER[0]}"
[[ $snapshot =~ ^[0-9A-Fa-f-]+$ ]]
pg_dump --snapshot="$snapshot" --schema=public --format=custom --no-owner --no-privileges --file="$dir/archive" "$src"
psql -XqAt -v ON_ERROR_STOP=1 "$src" -c "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; SET TRANSACTION SNAPSHOT '$snapshot';" -f "$dir/count.sql" > "$dir/source"
printf '%s\n' 'ROLLBACK;' '\q' >&"${HOLDER[1]}"
wait "$pid"
tables=$(wc -l < "$dir/source")
if (( tables != 70 )); then
  echo "Expected 70 visible public tables, found $tables" >&2
  exit 1
fi
pg_restore -l "$dir/archive" | sed -E '/^[0-9]+; [0-9]+ [0-9]+ SCHEMA - public /d' > "$dir/toc"
PGPASSWORD=$password pg_restore -L "$dir/toc" "${target[@]}" --single-transaction --exit-on-error --no-owner --no-privileges "$dir/archive"
PGPASSWORD=$password psql -XqAt -v ON_ERROR_STOP=1 "${target[@]}" -f "$dir/count.sql" > "$dir/target"
diff -u "$dir/source" "$dir/target"
bytes=$(wc -c < "$dir/archive")
cleanup
trap - EXIT
printf '{"gate":"#757","mode":"logical_pg_dump_pg_restore","tables_checked":70,"drift_tables":0,"dump_bytes":%d,"pass":true,"timestamp":"%s"}\n' "$bytes" "$(date -u +%FT%TZ)"
