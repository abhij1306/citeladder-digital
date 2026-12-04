#!/usr/bin/env bash
set -euo pipefail

usage() {
  cat <<'USAGE'
Usage: deploy/backup/backup.sh [--non-interactive] [--dir <path>]

Nightly backup of an apps host: pg_dumpall of every database (as the postgres superuser),
a row-count manifest per table, and a tar of each engine volume (n8n, Twenty, Chatwoot,
Postiz uploads, Uptime Kuma, Redis, Caddy certificates; the containers using a volume are
paused while it is archived), with sha256 sums. The set goes to
<target>/<UTC stamp>/ and sets older than BACKUP_KEEP_DAYS (default 30) are deleted.

Target: the S3-compatible bucket BACKUP_S3_BUCKET at BACKUP_S3_ENDPOINT (key
BACKUP_S3_ACCESS_KEY_ID / BACKUP_S3_SECRET_ACCESS_KEY, optional BACKUP_S3_REGION and
BACKUP_S3_PREFIX, default citeladder), or the directory BACKUP_LOCAL_DIR (default
<dir>/backups/nightly) when no bucket is set. Settings come from the environment or <dir>/.env.
A failure posts to SLACK_WEBHOOK_URL.
USAGE
}

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=deploy/lib/common.sh
source "$root/deploy/lib/common.sh"
# shellcheck source=deploy/backup/lib.sh
source "$root/deploy/backup/lib.sh"

dir="$(install_dir)"
while [[ $# -gt 0 ]]; do
  case "$1" in
    --) shift ;;
    --non-interactive) shift ;;
    --dir) [[ $# -ge 2 ]] || { usage >&2; exit 2; }; dir="$2"; shift 2 ;;
    -h | --help) usage; exit 0 ;;
    *) printf 'unknown argument: %s\n' "$1" >&2; usage >&2; exit 2 ;;
  esac
done

env_file="$dir/.env"
[[ -f "$env_file" ]] || die "$env_file not found: run deploy/install.sh first"
export CITELADDER_DIR="$dir"
stamp="$(date -u +%Y%m%dT%H%M%SZ)"
BACKUP_WORK_ROOT="$dir/backups"
work="$BACKUP_WORK_ROOT/work-$stamp"
step="starting"

paused=()

on_exit() {
  local status=$?
  if [[ ${#paused[@]} -gt 0 ]]; then docker unpause "${paused[@]}" >/dev/null 2>&1 || true; fi
  rm -rf "$work"
  if [[ $status -ne 0 ]]; then
    slack_alert "$env_file" ":rotating_light: CiteLadder backup $stamp on $(hostname) failed while $step (exit $status)."
  fi
}
trap on_exit EXIT

apps_psql() {
  bash "$root/deploy/apps.sh" exec postgres psql -U postgres -v ON_ERROR_STOP=1 "$@"
}

archive_volumes() {
  local project="$1" image="$2" volume name
  while read -r volume; do
    [[ -n "$volume" ]] || continue
    name="${volume#"${project}"_}"
    if skipped_volume "$name"; then continue; fi
    mapfile -t paused < <(docker ps -q --filter "volume=$volume" --filter status=running)
    if [[ ${#paused[@]} -gt 0 ]]; then docker pause "${paused[@]}" >/dev/null; fi
    docker run --rm --network none -v "$volume:/data:ro" -v "$work/volumes:/out" "$image" \
      tar -czf "/out/$name.tar.gz" -C /data .
    if [[ ${#paused[@]} -gt 0 ]]; then docker unpause "${paused[@]}" >/dev/null; fi
    paused=()
  done < <(docker volume ls -q --filter "label=com.docker.compose.project=$project")
}

keep_days="$(backup_setting "$env_file" BACKUP_KEEP_DAYS)"
keep_days="${keep_days:-30}"
[[ "$keep_days" =~ ^[0-9]+$ && "$keep_days" -ge 1 ]] || die "BACKUP_KEEP_DAYS must be a whole number of days"
project="$(env_get "$env_file" COMPOSE_PROJECT_NAME)"
project="${project:-citeladder}"
postgres_image="$(backup_version "$dir" "$root" POSTGRES_IMAGE)"
rclone_image="$(backup_version "$dir" "$root" RCLONE_IMAGE)"
target="$(backup_target "$env_file" "$dir")"

install -d -m 700 "$BACKUP_WORK_ROOT" "$work" "$work/volumes"
step="dumping the databases"
log "backup $stamp: $step"
bash "$root/deploy/apps.sh" exec postgres pg_dumpall -U postgres | gzip >"$work/postgres.sql.gz"
step="counting rows"
table_counts apps_psql >"$work/tables.tsv"
step="archiving the engine volumes"
log "backup $stamp: $step"
archive_volumes "$project" "$postgres_image"
step="writing checksums"
sums="$(cd "$work" && find . -type f -printf '%P\n' | LC_ALL=C sort | xargs sha256sum)"
printf '%s\n' "$sums" >"$work/SHA256SUMS"
step="uploading"
log "backup $stamp: uploading to $target/$stamp"
rclone_run "$env_file" "$rclone_image" "$target" copy "$work" "$target/$stamp" --quiet
step="pruning sets older than $keep_days days"
rclone_run "$env_file" "$rclone_image" "$target" delete "$target" --min-age "${keep_days}d" --quiet
rclone_run "$env_file" "$rclone_image" "$target" rmdirs "$target" --leave-root --quiet
date -u +%Y-%m-%dT%H:%M:%SZ >"$BACKUP_WORK_ROOT/last-success"
log "backup $stamp done: $(wc -l <"$work/tables.tsv") tables, $(find "$work/volumes" -type f | wc -l) volumes"
