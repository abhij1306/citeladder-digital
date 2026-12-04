#!/usr/bin/env bash
set -euo pipefail

usage() {
  cat <<'USAGE'
Usage: deploy/backup/restore-test.sh [--non-interactive] [--dir <path>] [--set <stamp>] [--keep]

Weekly restore test: fetches the newest backup set (or --set <UTC stamp>) from the backup
target that backup.sh writes to, checks its sha256 sums, restores the pg_dumpall into a
throwaway Postgres container (pinned POSTGRES_IMAGE, no network), and compares every
database and table with the manifest taken at backup time. Each volume archive must be a
readable tar. A failure posts to SLACK_WEBHOOK_URL. The live databases are never touched.

  --keep   Keep the downloaded set and the scratch container for inspection.

To restore for real, see docs/operator-guide.md (gunzip -c postgres.sql.gz | psql as postgres).
USAGE
}

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=deploy/lib/common.sh
source "$root/deploy/lib/common.sh"
# shellcheck source=deploy/backup/lib.sh
source "$root/deploy/backup/lib.sh"

dir="$(install_dir)"
set_stamp=""
keep=false
while [[ $# -gt 0 ]]; do
  case "$1" in
    --) shift ;;
    --non-interactive) shift ;;
    --dir) [[ $# -ge 2 ]] || { usage >&2; exit 2; }; dir="$2"; shift 2 ;;
    --set) [[ $# -ge 2 && "$2" =~ ^[0-9]{8}T[0-9]{6}Z$ ]] || { usage >&2; exit 2; }; set_stamp="$2"; shift 2 ;;
    --keep) keep=true; shift ;;
    -h | --help) usage; exit 0 ;;
    *) printf 'unknown argument: %s\n' "$1" >&2; usage >&2; exit 2 ;;
  esac
done

env_file="$dir/.env"
[[ -f "$env_file" ]] || die "$env_file not found: run deploy/install.sh first"
BACKUP_WORK_ROOT="$dir/backups"
install -d -m 700 "$BACKUP_WORK_ROOT"
work="$(mktemp -d "$BACKUP_WORK_ROOT/restore-test.XXXXXX")"
container="citeladder-restore-test-$(basename "$work" | tr -dc 'a-zA-Z0-9')"
step="starting"

on_exit() {
  local status=$?
  if [[ "$keep" == false ]]; then
    docker rm -f "$container" >/dev/null 2>&1 || true
    rm -rf "$work"
  fi
  if [[ $status -ne 0 ]]; then
    slack_alert "$env_file" ":rotating_light: CiteLadder restore test on $(hostname) failed while $step (exit $status)."
  fi
}
trap on_exit EXIT

scratch_psql() {
  docker exec -i "$container" psql -U postgres -v ON_ERROR_STOP=1 "$@"
}

wait_for_scratch() {
  local attempt
  for attempt in $(seq 1 60); do
    if docker logs "$container" 2>&1 | grep -q 'PostgreSQL init process complete' &&
      docker exec "$container" pg_isready -U postgres -q 2>/dev/null; then
      return 0
    fi
    sleep "$((attempt < 10 ? 1 : 2))"
  done
  die "the scratch Postgres did not start"
}

restore_dump() {
  local errors
  gunzip -c "$work/set/postgres.sql.gz" | docker exec -i "$container" psql -U postgres -d postgres -q \
    >/dev/null 2>"$work/restore.err" || true
  errors="$(grep -E '^(psql:.*)?ERROR' "$work/restore.err" | grep -v 'role "postgres" already exists' || true)"
  if [[ -n "$errors" ]]; then
    printf '%s\n' "$errors" | head -n 20 >&2
    die "the dump did not restore cleanly"
  fi
}

compare_tables() {
  local problems
  table_counts scratch_psql >"$work/restored.tsv"
  problems="$(awk -F '\t' '
    NR == FNR { expected[$1 FS $2] = $3; next }
    { restored[$1 FS $2] = $3 }
    END {
      for (key in expected) {
        if (!(key in restored)) print "missing table " key
        else if (expected[key] > 0 && restored[key] == 0) print "empty table " key " (had " expected[key] " rows)"
      }
      for (key in restored) if (!(key in expected)) print "unexpected table " key
    }' "$work/set/tables.tsv" "$work/restored.tsv")"
  if [[ -n "$problems" ]]; then
    printf '%s\n' "$problems" | head -n 20 >&2
    die "the restored databases differ from the manifest"
  fi
  if ! cmp -s "$work/set/tables.tsv" "$work/restored.tsv"; then
    warn "row counts moved while the backup ran: $(diff "$work/set/tables.tsv" "$work/restored.tsv" | grep -c '^>' || true) tables differ"
  fi
}

check_volumes() {
  local archive count=0
  for archive in "$work"/set/volumes/*.tar.gz; do
    [[ -e "$archive" ]] || continue
    tar -tzf "$archive" >/dev/null || die "unreadable volume archive $(basename "$archive")"
    count=$((count + 1))
  done
  printf '%s' "$count"
}

postgres_image="$(backup_version "$dir" "$root" POSTGRES_IMAGE)"
rclone_image="$(backup_version "$dir" "$root" RCLONE_IMAGE)"
target="$(backup_target "$env_file" "$dir")"

step="finding the newest backup set"
if [[ -z "$set_stamp" ]]; then
  set_stamp="$(rclone_run "$env_file" "$rclone_image" "$target" lsf --dirs-only "$target" |
    tr -d '/' | grep -E '^[0-9]{8}T[0-9]{6}Z$' | LC_ALL=C sort | tail -n 1 || true)"
fi
[[ -n "$set_stamp" ]] || die "no backup set found in $target"
step="downloading set $set_stamp"
log "restore test: $step"
rclone_run "$env_file" "$rclone_image" "$target" copy "$target/$set_stamp" "$work/set" --quiet
step="checking sha256 sums of $set_stamp"
(cd "$work/set" && sha256sum -c --quiet SHA256SUMS) || die "checksum mismatch in set $set_stamp"
step="starting a scratch Postgres"
docker run -d --name "$container" --network none -e POSTGRES_PASSWORD="$(random_hex 16)" \
  "$postgres_image" >/dev/null
wait_for_scratch
step="restoring $set_stamp"
log "restore test: $step into $container"
restore_dump
step="comparing $set_stamp with its manifest"
compare_tables
step="reading the volume archives of $set_stamp"
volumes="$(check_volumes)"
log "restore test passed: set $set_stamp, $(cut -f1 "$work/set/tables.tsv" | sort -u | wc -l) databases, $(wc -l <"$work/set/tables.tsv") tables, $volumes volume archives"
