#!/usr/bin/env bash
set -euo pipefail

usage() {
  cat <<'USAGE'
Usage: deploy/n8n/flow-e2e.sh [--keep] [--non-interactive]

Gate T044: starts the core and flows profiles (mocks + n8n) as compose project FLOW_E2E_PROJECT
(default citeladder-flow-e2e), bootstraps n8n for the demo client, then runs the abandoned checkout
flow end to end on the mocks (Shopify webhook -> Chatwoot -> Listmonk -> Meta audience) with
packages/adapters/n8n/flow.e2e.test.ts. Removes its stack and volumes at the end unless --keep.
Host ports: FLOW_E2E_N8N_PORT (default 35678), FLOW_E2E_MOCKS_PORT (default 34010),
FLOW_E2E_POSTGRES_PORT (default 35432), FLOW_E2E_REDIS_PORT (default 36379).
USAGE
}

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
keep=0
while [[ $# -gt 0 ]]; do
  case "$1" in
    --) shift ;;
    --non-interactive) shift ;;
    --keep) keep=1; shift ;;
    -h | --help) usage; exit 0 ;;
    *) printf 'unknown argument: %s\n' "$1" >&2; usage >&2; exit 2 ;;
  esac
done

export STACK_PROJECT="${FLOW_E2E_PROJECT:-citeladder-flow-e2e}"
export DEV_N8N_PORT="${FLOW_E2E_N8N_PORT:-35678}"
export DEV_MOCKS_PORT="${FLOW_E2E_MOCKS_PORT:-34010}"
export DEV_POSTGRES_PORT="${FLOW_E2E_POSTGRES_PORT:-35432}"
export DEV_REDIS_PORT="${FLOW_E2E_REDIS_PORT:-36379}"
export MOCKS_SCENARIO=default
stack=(bash "$root/deploy/stack.sh")
work="$(mktemp -d)"
env_file="$work/flows.env"
printf 'DEV_N8N_PORT=%s\nN8N_BASE_URL=http://127.0.0.1:%s\n' "$DEV_N8N_PORT" "$DEV_N8N_PORT" >"$env_file"

cleanup() {
  if [[ "$keep" -eq 0 ]]; then "${stack[@]}" down --volumes >/dev/null 2>&1 || true; fi
  rm -rf "$work"
}
trap cleanup EXIT

printf '== starting mocks and n8n (%s)\n' "$STACK_PROJECT"
if ! "${stack[@]}" up --profile core --profile flows >"$work/up.log" 2>&1; then
  tail -n 30 "$work/up.log" >&2
  exit 1
fi
printf '== bootstrapping n8n for demo\n'
bash "$root/deploy/engines/bootstrap.sh" flows --client demo --env-file "$env_file"
api_key="$(sed -n 's/^N8N_API_KEY=//p' "$env_file" | tail -n 1 | tr -d "\"'")"
if [[ -z "$api_key" ]]; then
  printf 'bootstrap wrote no N8N_API_KEY\n' >&2
  exit 1
fi

printf '== running the abandoned checkout flow on the mocks\n'
cd "$root"
N8N_E2E_BASE_URL="http://127.0.0.1:$DEV_N8N_PORT" \
  N8N_E2E_API_KEY="$api_key" \
  N8N_E2E_MOCKS_URL="http://127.0.0.1:$DEV_MOCKS_PORT" \
  pnpm exec vitest run packages/adapters/n8n/flow.e2e.test.ts
