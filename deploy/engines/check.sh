#!/usr/bin/env bash
set -euo pipefail

usage() {
  cat <<'USAGE'
Usage: deploy/engines/check.sh [profile]... [--non-interactive]

Starts each engine profile on its own (default: mail flows crm wa social bi), waits for health,
bootstraps it twice for a demo client (the second run proves it is idempotent), then stops it.
Removes its own stack and volumes at the end. Runs as compose project CHECK_STACK_PROJECT
(default citeladder-engines), never the dev stack's STACK_PROJECT.
USAGE
}

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
profiles=()
while [[ $# -gt 0 ]]; do
  case "$1" in
    --) shift ;;
    --non-interactive) shift ;;
    -h | --help) usage; exit 0 ;;
    mail | flows | crm | wa | social | bi) profiles+=("$1"); shift ;;
    *) printf 'unknown argument: %s\n' "$1" >&2; usage >&2; exit 2 ;;
  esac
done
if [[ ${#profiles[@]} -eq 0 ]]; then profiles=(mail flows crm wa social bi); fi

export STACK_PROJECT="${CHECK_STACK_PROJECT:-citeladder-engines}"
stack=(bash "$root/deploy/stack.sh")
work="$(mktemp -d)"
env_file="$work/engines.env"

for name in DEV_LISTMONK_PORT DEV_N8N_PORT DEV_TWENTY_PORT DEV_CHATWOOT_PORT DEV_POSTIZ_PORT DEV_METABASE_PORT; do
  value="${!name:-}"
  if [[ -z "$value" && -f "$root/.env" ]]; then value="$(sed -n "s/^${name}=//p" "$root/.env" | tail -n 1 | tr -d "\"'")"; fi
  if [[ -n "$value" ]]; then printf '%s=%s\n' "$name" "$value" >>"$env_file"; fi
done

trap '"${stack[@]}" down --volumes >/dev/null 2>&1 || true; rm -rf "$work"' EXIT

results=()
failed=0
for profile in "${profiles[@]}"; do
  printf '== %s: starting\n' "$profile"
  if ! "${stack[@]}" up --profile "$profile" >"$work/$profile-up.log" 2>&1; then
    tail -n 20 "$work/$profile-up.log" >&2
    results+=("$profile: unhealthy")
    failed=1
    "${stack[@]}" down >/dev/null 2>&1 || true
    continue
  fi
  printf '== %s: healthy, bootstrapping\n' "$profile"
  if bash "$root/deploy/engines/bootstrap.sh" "$profile" --client demo --env-file "$env_file" &&
    bash "$root/deploy/engines/bootstrap.sh" "$profile" --client demo --env-file "$env_file"; then
    results+=("$profile: healthy, bootstrapped, idempotent")
  else
    results+=("$profile: healthy, bootstrap failed")
    failed=1
  fi
  "${stack[@]}" down >/dev/null 2>&1 || true
done

printf '\n'
printf '%s\n' "${results[@]}"
exit "$failed"
