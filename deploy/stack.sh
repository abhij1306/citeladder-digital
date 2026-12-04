#!/usr/bin/env bash
set -euo pipefail

usage() {
  cat <<'USAGE'
Usage: deploy/stack.sh <up|down> [--profile <name>]... [--volumes] [--non-interactive]
       deploy/stack.sh exec <service> <command>...

  up       Start the dev stack and wait until every service is healthy (default profile: core).
           Engine profiles: mail (Listmonk), flows (n8n), crm (Twenty), wa (Chatwoot),
           social (Postiz), bi (Metabase). Bootstrap them with deploy/engines/bootstrap.sh.
  down     Stop every profile of the dev stack. --volumes also deletes its data.
  exec     Run a command in a running service without a TTY.

Environment: STACK_PROJECT (compose project name, default citeladder-dev),
STACK_WAIT_TIMEOUT (seconds, default 900), DEV_*_PORT (host ports),
DEV_EXTRA_CA_FILE (CA bundle for engines that download at start), read from .env when present.
USAGE
}

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
action="${1:-}"
if [[ $# -gt 0 ]]; then shift; fi

env_value() {
  local name="$1"
  if [[ -n "${!name:-}" ]]; then
    printf '%s' "${!name}"
  elif [[ -f "$root/.env" ]]; then
    sed -n "s/^${name}=//p" "$root/.env" | tail -n 1 | sed "s/^\"\(.*\)\"$/\1/; s/^'\(.*\)'$/\1/"
  fi
}

command -v docker >/dev/null || { printf 'docker is not installed\n' >&2; exit 1; }

project="$(env_value STACK_PROJECT)"
project="${project:-citeladder-dev}"

compose=(docker compose --project-name "$project" --env-file "$root/deploy/versions.env")
if [[ -f "$root/.env" ]]; then compose+=(--env-file "$root/.env"); fi
compose+=(-f "$root/deploy/compose.dev.yaml")
extra_ca="$(env_value DEV_EXTRA_CA_FILE)"
if [[ -n "$extra_ca" ]]; then
  if [[ "$extra_ca" != /* ]]; then extra_ca="$root/$extra_ca"; fi
  [[ -f "$extra_ca" ]] || { printf 'DEV_EXTRA_CA_FILE not found: %s\n' "$extra_ca" >&2; exit 1; }
  export DEV_EXTRA_CA_FILE="$extra_ca"
  compose+=(-f "$root/deploy/engines/extra-ca.yaml")
fi

if [[ "$action" == exec ]]; then
  [[ $# -ge 2 ]] || { usage >&2; exit 2; }
  exec "${compose[@]}" exec -T "$@"
fi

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

case "$action" in
  up)
    if [[ ${#profiles[@]} -eq 0 ]]; then profiles=(core); fi
    profile_args=()
    for profile in "${profiles[@]}"; do
      if [[ "$profile" == core && ! -d "$root/node_modules" ]]; then
        printf 'run pnpm i first: the mocks service runs from the workspace\n' >&2
        exit 1
      fi
      profile_args+=(--profile "$profile")
    done
    wait_timeout="$(env_value STACK_WAIT_TIMEOUT)"
    "${compose[@]}" "${profile_args[@]}" up --detach --wait --wait-timeout "${wait_timeout:-900}" --remove-orphans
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
