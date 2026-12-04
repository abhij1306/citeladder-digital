#!/usr/bin/env bash
set -euo pipefail

usage() {
  cat <<'USAGE'
Usage: deploy/stack.sh <up|down> [--profile <name>]... [--volumes] [--non-interactive]

  up       Start the dev stack and wait until every service is healthy (default profile: core).
  down     Stop every profile of the dev stack. --volumes also deletes its data.

Environment: STACK_PROJECT (compose project name, default citeladder-dev),
DEV_POSTGRES_PORT, DEV_REDIS_PORT, DEV_MOCKS_PORT (host ports), read from .env when present.
USAGE
}

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
action="${1:-}"
if [[ $# -gt 0 ]]; then shift; fi

profiles=()
remove_volumes=false
while [[ $# -gt 0 ]]; do
  case "$1" in
    --) shift ;;
    --profile)
      [[ $# -ge 2 ]] || { usage >&2; exit 2; }
      profiles+=("$2")
      shift 2
      ;;
    --profile=*) profiles+=("${1#--profile=}"); shift ;;
    --volumes) remove_volumes=true; shift ;;
    --non-interactive) shift ;;
    -h | --help) usage; exit 0 ;;
    *) printf 'unknown argument: %s\n' "$1" >&2; usage >&2; exit 2 ;;
  esac
done

command -v docker >/dev/null || { printf 'docker is not installed\n' >&2; exit 1; }

project="${STACK_PROJECT:-}"
if [[ -z "$project" && -f "$root/.env" ]]; then
  project="$(sed -n 's/^STACK_PROJECT=//p' "$root/.env" | tail -n 1)"
fi
project="${project:-citeladder-dev}"

compose=(docker compose --project-name "$project" --env-file "$root/deploy/versions.env")
if [[ -f "$root/.env" ]]; then compose+=(--env-file "$root/.env"); fi
compose+=(-f "$root/deploy/compose.dev.yaml")

case "$action" in
  up)
    if [[ ${#profiles[@]} -eq 0 ]]; then profiles=(core); fi
    if [[ ! -d "$root/node_modules" ]]; then printf 'run pnpm i first: the mocks service runs from the workspace\n' >&2; exit 1; fi
    profile_args=()
    for profile in "${profiles[@]}"; do profile_args+=(--profile "$profile"); done
    "${compose[@]}" "${profile_args[@]}" up --detach --wait --remove-orphans
    ;;
  down)
    down_args=(--remove-orphans)
    if [[ "$remove_volumes" == true ]]; then down_args+=(--volumes); fi
    COMPOSE_PROFILES='*' "${compose[@]}" down "${down_args[@]}"
    ;;
  *)
    usage >&2
    exit 2
    ;;
esac
