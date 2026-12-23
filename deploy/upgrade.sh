#!/usr/bin/env bash
set -euo pipefail

usage() {
  cat <<'USAGE'
Usage: sudo deploy/upgrade.sh [--non-interactive] [--dir <path>]

Upgrades an installed host to this checkout (git pull first): backs up every database,
pulls the pinned images, builds the CiteLadder images, runs migrations and waits for health.
If anything fails it rolls back to the previous images and settings and prints how to
restore the database dump.
USAGE
}

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# shellcheck source=deploy/lib/common.sh
source "$root/deploy/lib/common.sh"

interactive=true
dir="$(install_dir)"
while [[ $# -gt 0 ]]; do
  case "$1" in
    --) shift ;;
    --non-interactive) interactive=false; shift ;;
    --dir) [[ $# -ge 2 ]] || { usage >&2; exit 2; }; dir="$2"; shift 2 ;;
    -h | --help) usage; exit 0 ;;
    *) printf 'unknown argument: %s\n' "$1" >&2; usage >&2; exit 2 ;;
  esac
done
if [[ ! -t 0 ]]; then interactive=false; fi

env_file="$dir/.env"
[[ -f "$env_file" ]] || die "$env_file not found: run deploy/install.sh first"
for key in APP_ENCRYPTION_KEY CREATOR_CONTACT_KEY CONTACT_KEY_SECRET MCP_RUN_TOKEN_SECRET; do
  [[ -n "$(env_get "$env_file" "$key")" ]] || env_set "$env_file" "$key" "$(random_hex 32)"
done
ensure_engine_db_passwords "$env_file"
metabase_warehouse_settings "$env_file"
export CITELADDER_DIR="$dir"
apps=(bash "$root/deploy/apps.sh")
stamp="$(date -u +%Y%m%dT%H%M%SZ)"
backups="$dir/backups"
dump="$backups/pre-upgrade-$stamp.sql.gz"
previous="$(env_get "$env_file" APP_VERSION)"
next="$(app_version "$root")"

if [[ "$interactive" == true ]]; then
  read -r -p "Upgrade CiteLadder Digital from ${previous:-unknown} to $next? [y/N] " answer
  [[ "$answer" =~ ^[Yy]$ ]] || die "cancelled"
fi

install -d -m 700 "$backups"
log "backing up all databases to $dump"
"${apps[@]}" exec postgres pg_dumpall -U postgres | gzip >"$dump"
chmod 600 "$dump"
cp -p "$env_file" "$backups/env-$stamp"
cp -p "$dir/versions.env" "$backups/versions-$stamp.env"

rollback() {
  warn "upgrade to $next failed; rolling back to ${previous:-the previous version}"
  cp -p "$backups/env-$stamp" "$env_file"
  cp -p "$backups/versions-$stamp.env" "$dir/versions.env"
  "${apps[@]}" up || warn "the previous version did not come back healthy; check deploy/apps.sh ps"
  printf 'Migrations may have run. To restore the database from before the upgrade:\n' >&2
  printf '  gunzip -c %s | deploy/apps.sh exec postgres psql -U postgres -d postgres\n' "$dump" >&2
  exit 1
}

cp "$root/deploy/versions.env" "$dir/versions.env"
chmod 600 "$dir/versions.env"
env_set "$env_file" APP_VERSION "$next"
refresh_profiles "$root" "$env_file"
public_actions="$(env_get "$env_file" ACTIONS_MCP_URL)"
if [[ -z "$(env_get "$env_file" PLATFORM_MCP_URL)" && "$public_actions" == https://*/actions/mcp ]]; then
  env_set "$env_file" PLATFORM_MCP_URL "${public_actions%/actions/mcp}/platform"
fi

log "pulling pinned engine images"
"${apps[@]}" pull --quiet || rollback
log "building CiteLadder images (version $next)"
"${apps[@]}" build || rollback
public_sealing_key "$env_file" || rollback
log "starting $(env_get "$env_file" COMPOSE_PROFILES), running migrations and waiting for health"
"${apps[@]}" up || rollback
store_platform_tokens "$root" "$env_file" || warn "tokens were not sealed into the store; re-run deploy/upgrade.sh"
if [[ ",$(env_get "$env_file" ENGINES)," == *,bi,* ]]; then
  ENGINE_EXEC_SCRIPT="$root/deploy/apps.sh" bash "$root/deploy/engines/bootstrap.sh" metabase --env-file "$env_file" \
    --non-interactive || warn "Metabase still reads with its old warehouse login; re-run deploy/engines/bootstrap.sh metabase"
fi
log "upgraded to $next; backup kept at $dump"
