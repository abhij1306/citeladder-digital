#!/usr/bin/env bash
set -euo pipefail

usage() {
  cat <<'USAGE'
Usage: deploy/test/postiz-offline.sh [--non-interactive]

Checks that the pinned Postiz image runs its database command without a network, with the
settings deploy/compose.apps.yaml gives it.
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

service="$(COMPOSE_PROFILES=social docker compose --env-file "$root/deploy/versions.env" \
  --env-file "$root/deploy/test/apps.ci.env" -f "$root/deploy/compose.apps.yaml" config --format json | jq -c '.services.postiz')"
image="$(jq -r '.image' <<<"$service")"
age="$(jq -r '.environment.NPM_CONFIG_DLX_CACHE_MAX_AGE // ""' <<<"$service")"
name="postiz-offline-$$"
trap 'docker rm -f "$name" >/dev/null 2>&1 || true' EXIT

timeout "${POSTIZ_OFFLINE_TIMEOUT:-60}" docker run --rm --name "$name" --network none \
  --env NPM_CONFIG_DLX_CACHE_MAX_AGE="$age" "$image" pnpm run prisma-db-push --help >/dev/null ||
  die "$image downloads its database tool at start: Postiz cannot start without npm"
log "$image starts its database command without a network"
