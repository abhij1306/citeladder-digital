#!/usr/bin/env bash
set -euo pipefail

usage() {
  cat <<'USAGE'
Usage: deploy/test/backup-in-container.sh [--non-interactive] [--keep]

Gate for backups and monitoring (T053), against this host's Docker daemon:
  1. starts the production Postgres and Uptime Kuma services (project BACKUP_TEST_PROJECT,
     default clbackup) and seeds two databases, a raw schema and an engine volume;
  2. runs backup.sh to an S3 mock (rclone serve s3) and restore-test.sh, which restores the
     dump into a scratch container and checks it against the manifest; old sets are pruned;
  3. repeats both with a filesystem target;
  4. corrupts a set and expects restore-test.sh to fail and post to a mock Slack webhook;
  5. provisions Uptime Kuma twice (monitors and Slack notification, idempotent);
  6. writes the systemd units with install-timer.sh twice (idempotent).

Environment: BACKUP_TEST_PROJECT (default clbackup), BACKUP_TEST_PORT_BASE (default 47300).
USAGE
}

keep=false
while [[ $# -gt 0 ]]; do
  case "$1" in
    --non-interactive) shift ;;
    --keep) keep=true; shift ;;
    -h | --help) usage; exit 0 ;;
    *) usage >&2; exit 2 ;;
  esac
done

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=deploy/lib/common.sh
source "$root/deploy/lib/common.sh"

project="${BACKUP_TEST_PROJECT:-clbackup}"
base="${BACKUP_TEST_PORT_BASE:-47300}"
s3_port=$((base + 1))
slack_port=$((base + 2))
work="$(mktemp -d /tmp/clbackup.XXXXXX)"
opt="$work/opt"
rclone_image="$(env_get "$root/deploy/versions.env" RCLONE_IMAGE)"
slack_pid=""

cleanup() {
  if [[ -n "$slack_pid" ]]; then kill "$slack_pid" 2>/dev/null || true; fi
  if [[ "$keep" == false ]]; then
    CITELADDER_DIR="$opt" bash "$root/deploy/apps.sh" down --volumes >/dev/null 2>&1 || true
    docker rm -f "$project-s3" >/dev/null 2>&1 || true
    docker volume rm "${project}_n8n-data" >/dev/null 2>&1 || true
    rm -rf "$work"
  fi
}
trap cleanup EXIT

check() {
  local description="$1"
  shift
  if "$@"; then
    printf 'ok   %s\n' "$description"
  else
    printf 'FAIL %s\n' "$description" >&2
    exit 1
  fi
}

if [[ -n "$(docker ps -aq --filter "label=com.docker.compose.project=$project")$(docker volume ls -q --filter "label=com.docker.compose.project=$project")" ]] ||
  docker inspect "$project-s3" >/dev/null 2>&1; then
  rm -rf "$work"
  trap - EXIT
  die "Docker project $project already has containers or volumes; set BACKUP_TEST_PROJECT to an unused name"
fi
mkdir -p "$opt" "$work/s3/backups" "$work/units"
{
  cat "$root/deploy/test/apps.ci.env"
  printf '%s\n' "COMPOSE_PROJECT_NAME=$project" "COMPOSE_PROFILES=" "ENGINES=mail" "ENGINE_ADMIN_USER=citeladder" \
    "WAIT_TIMEOUT=300" "BACKUP_S3_ENDPOINT=http://127.0.0.1:$s3_port" "BACKUP_S3_BUCKET=backups" \
    "BACKUP_S3_ACCESS_KEY_ID=clbackup-key" "BACKUP_S3_SECRET_ACCESS_KEY=clbackup-secret-$(random_hex 8)" \
    "SLACK_WEBHOOK_URL=http://127.0.0.1:$slack_port/services/T000/B000/x"
} >"$opt/.env"
chmod 600 "$opt/.env"
cp "$root/deploy/versions.env" "$opt/versions.env"
env_file="$opt/.env"
apps=(env CITELADDER_DIR="$opt" bash "$root/deploy/apps.sh")

log "starting postgres and uptime-kuma (project $project)"
"${apps[@]}" up postgres uptime-kuma
psql_live() { "${apps[@]}" exec postgres psql -U postgres -v ON_ERROR_STOP=1 -q "$@"; }
psql_live -d citeladder <<'SQL'
create schema raw_demo;
create table raw_demo.shopify_raw__stream_orders (id int primary key, data jsonb);
insert into raw_demo.shopify_raw__stream_orders select g, jsonb_build_object('n', g) from generate_series(1, 2500) g;
revoke execute on function pg_catalog.set_config(text, text, boolean) from public;
create database listmonk;
SQL
psql_live -d listmonk -c "create table subscribers (id int); insert into subscribers select generate_series(1, 42);"
docker volume create --label "com.docker.compose.project=$project" "${project}_n8n-data" >/dev/null
docker run --rm -v "${project}_n8n-data:/data" "$rclone_image" touch /data/workflow.json

docker run -d --name "$project-s3" -p "127.0.0.1:$s3_port:8080" -v "$work/s3:/data" "$rclone_image" \
  serve s3 /data --addr :8080 --auth-key "clbackup-key,$(env_get "$env_file" BACKUP_S3_SECRET_ACCESS_KEY)" >/dev/null
SLACK_LOG="$work/slack.log" SLACK_PORT="$slack_port" node -e '
  const { createServer } = require("node:http");
  const { appendFileSync } = require("node:fs");
  createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => { body += chunk; });
    req.on("end", () => { appendFileSync(process.env.SLACK_LOG, body + "\n"); res.end("ok"); });
  }).listen(Number(process.env.SLACK_PORT), "127.0.0.1");
' &
slack_pid=$!
curl -s --retry 20 --retry-all-errors --retry-delay 1 -o /dev/null "http://127.0.0.1:$s3_port/" ||
  die "the S3 mock did not start"
curl -fsS --retry 20 --retry-connrefused --retry-delay 1 -o /dev/null -X POST "http://127.0.0.1:$slack_port/ready" ||
  die "the mock Slack webhook did not start"
: >"$work/slack.log"
old="$work/s3/backups/citeladder/20200101T000000Z"
mkdir -p "$old"
printf 'old\n' >"$old/SHA256SUMS"
touch -d '40 days ago' "$old/SHA256SUMS"

log "S3 target: backup and restore test"
bash "$root/deploy/backup/backup.sh" --non-interactive --dir "$opt"
sets() {
  local target="$1"
  find "$target" -mindepth 1 -maxdepth 1 -type d -name '20*' -printf '%f\n' | sort
}
newest="$(sets "$work/s3/backups/citeladder" | tail -n 1)"
check "backup set $newest is in the bucket" test -f "$work/s3/backups/citeladder/$newest/postgres.sql.gz"
check "the engine volume is archived" test -f "$work/s3/backups/citeladder/$newest/volumes/n8n-data.tar.gz"
check "the postgres volume is not archived" test ! -e "$work/s3/backups/citeladder/$newest/volumes/postgres-data.tar.gz"
check "sets older than 30 days are pruned" test ! -e "$old"
check "the manifest counts the raw rows" grep -q $'^citeladder\traw_demo.shopify_raw__stream_orders\t2500$' \
  "$work/s3/backups/citeladder/$newest/tables.tsv"
bash "$root/deploy/backup/restore-test.sh" --non-interactive --dir "$opt"

log "filesystem target: backup and restore test"
env_set "$env_file" BACKUP_S3_BUCKET ""
env_set "$env_file" BACKUP_LOCAL_DIR "$work/local"
bash "$root/deploy/backup/backup.sh" --non-interactive --dir "$opt"
check "one set in the local target" test "$(sets "$work/local" | wc -l)" -eq 1
bash "$root/deploy/backup/restore-test.sh" --non-interactive --dir "$opt"

log "a corrupt set fails the restore test and alerts Slack"
local_set="$(sets "$work/local" | tail -n 1)"
printf 'corrupt' >"$work/local/$local_set/postgres.sql.gz"
check "restore test refuses the corrupt set" bash -c "! bash '$root/deploy/backup/restore-test.sh' --non-interactive --dir '$opt'"
check "Slack received the restore-test alert" grep -q 'restore test on .* failed while checking sha256 sums' "$work/slack.log"

log "Uptime Kuma provisioning"
check "the plan has one monitor per enabled site" \
  test "$(bash "$root/deploy/monitoring/provision.sh" --plan --dir "$opt" | jq -r '[.monitors[].name] | join(",")')" == "mail.citeladder.test"
bash "$root/deploy/monitoring/provision.sh" --non-interactive --dir "$opt"
bash "$root/deploy/monitoring/provision.sh" --non-interactive --dir "$opt"
kuma_sql() {
  local query="$1"
  "${apps[@]}" exec uptime-kuma sqlite3 /app/data/kuma.db "$query"
}
check "one monitor per site after two runs" test "$(kuma_sql 'select count(*) from monitor')" -eq 1
check "one Slack notification, default for every monitor" \
  test "$(kuma_sql "select count(*) from notification where name = 'CiteLadder Slack' and is_default = 1")" -eq 1
check "the monitor uses the Slack notification" test "$(kuma_sql 'select count(*) from monitor_notification')" -eq 1

log "systemd timers"
bash "$root/deploy/backup/install-timer.sh" --non-interactive --dir "$opt" --unit-dir "$work/units"
check "four units written" test "$(find "$work/units" -name 'citeladder-*' | wc -l)" -eq 4
check "nightly backup at 21:00 UTC" grep -q '^OnCalendar=\*-\*-\* 21:00:00 UTC$' "$work/units/citeladder-backup.timer"
check "units point at this install" grep -q "backup.sh --non-interactive --dir $opt$" "$work/units/citeladder-backup.service"
check "a second run changes nothing" test -z "$(bash "$root/deploy/backup/install-timer.sh" --non-interactive --dir "$opt" --unit-dir "$work/units" 2>/dev/null)"
log "backup and monitoring test passed"
