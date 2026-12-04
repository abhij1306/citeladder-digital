#!/usr/bin/env bash
set -euo pipefail

usage() {
  cat <<'USAGE'
Usage: deploy/test/build-images.sh [--non-interactive]

Validates deploy/compose.apps.yaml for every profile and builds the CiteLadder images whose
packages exist in this checkout (tag citeladder/<name>:ci). EXTRA_CA_FILE adds a CA bundle
to the build, for TLS-intercepting proxies.
USAGE
}

case "${1:-}" in
  -h | --help) usage; exit 0 ;;
  "" | --non-interactive) ;;
  *) usage >&2; exit 2 ;;
esac

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=deploy/lib/common.sh
source "$root/deploy/lib/common.sh"

compose=(docker compose --project-name clbuild --env-file "$root/deploy/versions.env"
  --env-file "$root/deploy/test/apps.ci.env" -f "$root/deploy/compose.apps.yaml")

COMPOSE_PROFILES='*' "${compose[@]}" config --quiet
log "compose.apps.yaml is valid for every profile"
profiles="$(app_profiles "$root" | paste -sd, -)"
log "building migrate and app profiles: $profiles"
cd "$root"
COMPOSE_PROFILES="$profiles" "${compose[@]}" build
docker image ls --filter reference='citeladder/*:ci' --format '{{.Repository}}:{{.Tag}} {{.Size}}'
