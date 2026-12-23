#!/usr/bin/env bash
set -euo pipefail

usage() {
  cat <<'USAGE'
Usage: deploy/apps.sh <up|build|pull|down|exec|restart|ps|logs|config> [args]...

Runs docker compose for the production apps host (deploy/compose.apps.yaml) with the
settings that deploy/install.sh wrote to $CITELADDER_DIR/.env (default /opt/citeladder-digital).
Each run copies the per-client settings (META_AD_ACCOUNT_<SLUG>, META_PAGE_ID_<SLUG>,
N8N_FLOW_SETTINGS_<SLUG>, N8N_FLOW_CREDENTIALS_<SLUG>, CHATWOOT_ACCOUNT_ID_<SLUG>, GOOGLE_ADS_CUSTOMER_ID_<SLUG>,
GA4_PROPERTY_ID_<SLUG>, CITELADDER_PROJECT_ID_<SLUG>, FLIPKART_APP_ID_<SLUG>, AMAZON_ADS_PROFILE_ID_<SLUG>) from .env to client-settings.env next to it, which the
worker and the platform MCP gateway load; run "up" after changing them.

  up       Start every enabled profile and wait until all services are healthy.
  build    Build the CiteLadder images (console, worker, MCP servers and gateway, migrations).
  pull     Pull the pinned engine images that are not present yet.
  down     Stop every service; extra args go to docker compose down (e.g. --volumes).
  exec     Run a command in a running service without a TTY.
  restart  Restart services and wait until they are healthy again.
USAGE
}

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# shellcheck source=deploy/lib/common.sh
source "$root/deploy/lib/common.sh"

dir="$(install_dir)"
[[ "$dir" == /* ]] || dir="$PWD/$dir"
env_file="$dir/.env"
action="${1:-}"
if [[ $# -gt 0 ]]; then shift; fi
case "$action" in
  -h | --help | "") usage; exit 0 ;;
  *) ;;
esac

command -v docker >/dev/null || die "docker is not installed"
[[ -f "$env_file" ]] || die "$env_file not found: run deploy/install.sh first"

versions="$dir/versions.env"
if [[ ! -f "$versions" ]]; then versions="$root/deploy/versions.env"; fi
project="$(env_get "$env_file" COMPOSE_PROJECT_NAME)"
COMPOSE_PROFILES="$(env_get "$env_file" COMPOSE_PROFILES)"
export COMPOSE_PROFILES
wait_timeout="$(env_get "$env_file" WAIT_TIMEOUT)"
CLIENT_SETTINGS_FILE="$dir/client-settings.env"
client_settings "$env_file" "$CLIENT_SETTINGS_FILE"
export CLIENT_SETTINGS_FILE

compose=(docker compose --project-name "${project:-citeladder}" --env-file "$versions" --env-file "$env_file"
  -f "$root/deploy/compose.apps.yaml")
if [[ -n "$(env_get "$env_file" AIRBYTE_LINK_ADDRESS)" ]]; then compose+=(-f "$root/deploy/airbyte/postgres-link.yaml"); fi
if [[ -z "$(env_get "$env_file" SECRETS_PUBLIC_KEY)" ]]; then compose+=(-f "$root/deploy/console-before-split.yaml"); fi

case "$action" in
  up) cd "$root" && exec "${compose[@]}" up --detach --wait --wait-timeout "${wait_timeout:-1800}" --remove-orphans "$@" ;;
  build) cd "$root" && exec "${compose[@]}" build "$@" ;;
  pull) exec "${compose[@]}" pull --ignore-buildable --policy missing "$@" ;;
  down) COMPOSE_PROFILES='*' exec "${compose[@]}" down --remove-orphans "$@" ;;
  exec) exec "${compose[@]}" exec -T "$@" ;;
  restart)
    "${compose[@]}" restart "$@"
    exec "${compose[@]}" up --detach --wait --wait-timeout "${wait_timeout:-1800}" --no-recreate "$@"
    ;;
  ps | logs | config) exec "${compose[@]}" "$action" "$@" ;;
  *) usage >&2; exit 2 ;;
esac
