#!/usr/bin/env bash
set -euo pipefail

usage() {
  cat <<'USAGE'
Usage: deploy/monitoring/provision.sh [--non-interactive] [--dir <path>] [--plan]

Sets up Uptime Kuma (status.<domain>) on a running apps host: creates the admin
(ENGINE_ADMIN_USER / ENGINE_ADMIN_PASSWORD) on first run, a Slack notification from
SLACK_WEBHOOK_URL that every monitor uses, and one HTTP monitor per site (console and each
engine, checked through Caddy with its Host header) plus the worker heartbeat (/health).
Existing monitors are kept, so it is safe to re-run after adding engines.

  --plan   Print the monitor plan as JSON and exit without contacting Uptime Kuma.
USAGE
}

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=deploy/lib/common.sh
source "$root/deploy/lib/common.sh"

dir="$(install_dir)"
plan_only=false
while [[ $# -gt 0 ]]; do
  case "$1" in
    --) shift ;;
    --non-interactive) shift ;;
    --plan) plan_only=true; shift ;;
    --dir) [[ $# -ge 2 ]] || { usage >&2; exit 2; }; dir="$2"; shift 2 ;;
    -h | --help) usage; exit 0 ;;
    *) printf 'unknown argument: %s\n' "$1" >&2; usage >&2; exit 2 ;;
  esac
done

env_file="$dir/.env"
[[ -f "$env_file" ]] || die "$env_file not found: run deploy/install.sh first"

monitor_plan() {
  local domain profiles engines
  domain="$(env_get "$env_file" BASE_DOMAIN)"
  profiles="$(env_get "$env_file" COMPOSE_PROFILES)"
  engines="$(env_get "$env_file" ENGINES)"
  jq -cn --arg domain "$domain" --arg profiles "$profiles" --arg engines "$engines" \
    --arg slack "$(env_get "$env_file" SLACK_WEBHOOK_URL)" '
    ($profiles | split(",")) as $enabled
    | ((if ($enabled | index("console")) then ["console"] else [] end) + ($engines | split(",") | map(select(. != ""))))
      as $sites
    | {
        slackWebhookUrl: (if $slack == "" then null else $slack end),
        monitors: (
          [$sites[] | {name: "\(.).\($domain)", url: "http://caddy/", host: "\(.).\($domain)",
            description: "https://\(.).\($domain) through Caddy"}]
          + (if ($enabled | index("worker")) then
              [{name: "worker heartbeat", url: "http://worker:8080/health", description: "Worker job loop"}]
            else [] end)
        )
      }'
}

plan="$(monitor_plan)"
if [[ "$plan_only" == true ]]; then
  printf '%s\n' "$plan"
  exit 0
fi

export KUMA_PLAN="$plan"
KUMA_USER="$(env_get "$env_file" ENGINE_ADMIN_USER)"
KUMA_PASSWORD="$(env_get "$env_file" ENGINE_ADMIN_PASSWORD)"
export KUMA_USER KUMA_PASSWORD
[[ -n "$KUMA_USER" && -n "$KUMA_PASSWORD" ]] || die "ENGINE_ADMIN_USER and ENGINE_ADMIN_PASSWORD must be set in $env_file"

attempts="${KUMA_PROVISION_ATTEMPTS:-10}"
for attempt in $(seq 1 "$attempts"); do
  if CITELADDER_DIR="$dir" bash "$root/deploy/apps.sh" exec -e KUMA_PLAN -e KUMA_USER -e KUMA_PASSWORD \
    uptime-kuma node --input-type=module - <"$root/deploy/monitoring/provision.mjs"; then
    log "Uptime Kuma monitors are in place (https://status.$(env_get "$env_file" BASE_DOMAIN))"
    exit 0
  fi
  if [[ "$attempt" -lt "$attempts" ]]; then
    warn "Uptime Kuma is not ready yet (attempt $attempt of $attempts)"
    sleep 6
  fi
done
die "could not provision Uptime Kuma"
