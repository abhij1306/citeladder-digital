#!/usr/bin/env bash
set -euo pipefail

usage() {
  cat <<'USAGE'
Usage: sudo deploy/airbyte/install-airbyte.sh [--non-interactive] [--dry-run] [--low-resource]
                                              [--host <name>] [--port <n>] [--dir <path>]
                                              [--warehouse-only]

Installs Airbyte with abctl (version pinned in deploy/versions.env, checksum verified) on this
host, which is the data host or, with install.sh --with-airbyte, the apps host as well.
Airbyte needs 4 vCPU and 8 GB RAM; with fewer than 4 vCPU --low-resource is used.

When an apps install is found in --dir (default /opt/citeladder-digital), it also:
  - creates the warehouse login airbyte_loader (CREATE on the citeladder database) with a
    generated password AIRBYTE_LOADER_PASSWORD kept in .env;
  - writes AIRBYTE_API_BASE, AIRBYTE_CLIENT_ID, AIRBYTE_CLIENT_SECRET and AIRBYTE_WORKSPACE_ID
    to .env for the worker and for `pnpm --filter @citeladder/ingest airbyte:connect`.
Safe to re-run: abctl upgrades in place and kept settings are reused.

  --dry-run        Print every step and command without changing anything.
  --low-resource   Pass --low-resource-mode to abctl (2 vCPU / 8 GB, no Connector Builder).
  --host <name>    Host name Airbyte answers on (abctl --host), e.g. airbyte.internal.
  --port <n>       Host port for the Airbyte UI and API (default 8000).
  AIRBYTE_SCHEME   http (default: abctl serves plain HTTP on a private port) or https when a
                   TLS proxy fronts Airbyte.
  --warehouse-only Only refresh airbyte_loader and its grants on every raw_<client> schema
                   (run on the apps host after adding a client).
USAGE
}

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=deploy/lib/common.sh
source "$root/deploy/lib/common.sh"

dry_run=false
warehouse_only=false
low_resource=false
host=""
port=8000
dir="$(install_dir)"
while [[ $# -gt 0 ]]; do
  case "$1" in
    --) shift ;;
    --non-interactive) shift ;;
    --dry-run) dry_run=true; shift ;;
    --low-resource) low_resource=true; shift ;;
    --warehouse-only) warehouse_only=true; shift ;;
    --host) [[ $# -ge 2 ]] || { usage >&2; exit 2; }; host="$2"; shift 2 ;;
    --port) [[ $# -ge 2 && "$2" =~ ^[0-9]+$ ]] || { usage >&2; exit 2; }; port="$2"; shift 2 ;;
    --dir) [[ $# -ge 2 ]] || { usage >&2; exit 2; }; dir="$2"; shift 2 ;;
    -h | --help) usage; exit 0 ;;
    *) printf 'unknown argument: %s\n' "$1" >&2; usage >&2; exit 2 ;;
  esac
done

versions="$root/deploy/versions.env"
version="$(env_get "$versions" ABCTL_VERSION)"
[[ "$version" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]] || die "ABCTL_VERSION in deploy/versions.env must be an exact version"
env_file="$dir/.env"
scheme="${AIRBYTE_SCHEME:-http}"
[[ "$scheme" == http || "$scheme" == https ]] || die "AIRBYTE_SCHEME must be http or https"
api_base="$scheme://${host:-localhost}:$port/api/public/v1"
worker_api_base="$scheme://${host:-host.docker.internal}:$port/api/public/v1"

run() {
  if [[ "$dry_run" == true ]]; then
    printf '+ %s\n' "$*"
  else
    "$@"
  fi
}

arch_suffix() {
  case "$(uname -m)" in
    x86_64 | amd64) printf 'linux-amd64' ;;
    aarch64 | arm64) printf 'linux-arm64' ;;
    *) die "unsupported CPU architecture: $(uname -m)" ;;
  esac
}

install_abctl() {
  local suffix sum key archive tmp
  suffix="$(arch_suffix)"
  key="ABCTL_SHA256_$(tr 'a-z-' 'A-Z_' <<<"$suffix")"
  sum="$(env_get "$versions" "$key")"
  [[ "$sum" =~ ^[0-9a-f]{64}$ ]] || die "$key in deploy/versions.env must be a sha256"
  if command -v abctl >/dev/null && [[ "$(abctl version 2>/dev/null)" == *"$version"* ]]; then
    log "abctl $version is installed"
    return 0
  fi
  [[ "$dry_run" == true || $EUID -eq 0 ]] || die "installing abctl needs root"
  archive="abctl-$version-$suffix.tar.gz"
  tmp="$(mktemp -d)"
  log "installing abctl $version ($suffix)"
  run curl -fsSL --proto '=https' --tlsv1.2 -o "$tmp/$archive" \
    "https://github.com/airbytehq/abctl/releases/download/$version/$archive"
  if [[ "$dry_run" == true ]]; then
    printf '+ verify sha256 %s %s\n' "$sum" "$archive"
  else
    printf '%s  %s\n' "$sum" "$tmp/$archive" | sha256sum -c --quiet - || die "abctl checksum mismatch"
  fi
  run tar -xzf "$tmp/$archive" -C "$tmp"
  run install -m 0755 "$tmp/abctl-$version-$suffix/abctl" /usr/local/bin/abctl
  rm -rf "$tmp"
}

install_airbyte() {
  local args=(local install --port "$port")
  if [[ -n "$host" ]]; then args+=(--host "$host" --insecure-cookies); fi
  if [[ "$low_resource" == true || "$(nproc)" -lt 4 ]]; then args+=(--low-resource-mode); fi
  log "installing Airbyte with abctl ${args[*]} (up to 30 minutes)"
  run abctl "${args[@]}"
}

credential() {
  local name="$1" text="$2"
  sed -n "s/^[[:space:]]*$name:[[:space:]]*//p" <<<"$text" | head -n 1 | tr -d '[:space:]'
}

workspace_id() {
  local id="$1" secret="$2" token
  token="$(curl -fsS --retry 10 --retry-all-errors --retry-delay 6 -X POST -H 'Content-Type: application/json' "$api_base/applications/token" \
    --data-binary @- <<<"$(jq -cn --arg id "$id" --arg secret "$secret" \
      '{client_id: $id, client_secret: $secret, "grant-type": "client_credentials"}')" | jq -r '.access_token')"
  [[ -n "$token" && "$token" != null ]] || return 1
  curl -fsS --retry 5 --retry-all-errors --retry-delay 6 -H "Authorization: Bearer $token" "$api_base/workspaces?limit=1" | jq -r '.data[0].workspaceId // empty'
}

record_credentials() {
  local text id secret workspace
  if [[ "$dry_run" == true ]]; then
    printf '+ abctl local credentials -> %s: AIRBYTE_API_BASE, AIRBYTE_CLIENT_ID, AIRBYTE_CLIENT_SECRET, AIRBYTE_WORKSPACE_ID\n' "$env_file"
    return 0
  fi
  text="$(NO_COLOR=1 abctl local credentials 2>&1 | sed 's/\x1b\[[0-9;]*[A-Za-z]//g')"
  id="$(credential Client-Id "$text")"
  secret="$(credential Client-Secret "$text")"
  [[ "$id" =~ ^[A-Za-z0-9-]+$ && "$secret" =~ ^[A-Za-z0-9_-]+$ ]] ||
    die "could not read the Airbyte application credentials (abctl local credentials)"
  workspace="$(workspace_id "$id" "$secret")" || die "the Airbyte API at $api_base did not answer"
  [[ "$workspace" =~ ^[0-9a-f-]{36}$ ]] || die "no Airbyte workspace found at $api_base"
  env_set "$env_file" AIRBYTE_API_BASE "$worker_api_base"
  env_set "$env_file" AIRBYTE_CLIENT_ID "$id"
  env_set "$env_file" AIRBYTE_CLIENT_SECRET "$secret"
  env_set "$env_file" AIRBYTE_WORKSPACE_ID "$workspace"
  log "Airbyte API credentials written to $env_file"
}

loader_role() {
  local password
  password="$(env_get "$env_file" AIRBYTE_LOADER_PASSWORD)"
  if [[ -z "$password" ]]; then
    password="$(random_hex 24)"
    if [[ "$dry_run" == false ]]; then env_set "$env_file" AIRBYTE_LOADER_PASSWORD "$password"; fi
  fi
  log "ensuring the warehouse login airbyte_loader"
  if [[ "$dry_run" == true ]]; then
    printf '+ deploy/apps.sh exec postgres psql: create or update role airbyte_loader; grant create on database citeladder\n'
    return 0
  fi
  CITELADDER_DIR="$dir" bash "$root/deploy/apps.sh" exec postgres \
    psql -v ON_ERROR_STOP=1 -v password="$password" -U postgres -d citeladder -q <<'SQL'
select format('create role airbyte_loader login password %L', :'password')
where not exists (select 1 from pg_roles where rolname = 'airbyte_loader') \gexec
select format('alter role airbyte_loader login password %L', :'password') \gexec
grant create, connect on database citeladder to airbyte_loader;
select format('grant usage, create on schema %I to airbyte_loader', nspname)
from pg_namespace where nspname like 'raw\_%' \gexec
select format('alter table %I.%I owner to airbyte_loader', schemaname, tablename)
from pg_tables where schemaname like 'raw\_%' and tableowner <> 'airbyte_loader' \gexec
SQL
}

if [[ "$dry_run" == true ]]; then log "dry run: nothing is changed"; fi
if [[ "$warehouse_only" == true ]]; then
  [[ -f "$env_file" ]] || die "$env_file not found: --warehouse-only runs on the apps host"
  loader_role
  exit 0
fi
command -v curl >/dev/null || die "curl is required"
command -v docker >/dev/null || die "Docker is required (abctl runs Airbyte in a kind cluster)"
install_abctl
install_airbyte
if [[ -f "$env_file" ]]; then
  record_credentials
  loader_role
  log "next: connect each client with pnpm --filter @citeladder/ingest airbyte:connect (see deploy/airbyte/README.md)"
else
  log "no apps install in $dir: copy the output of 'abctl local credentials' to the apps host (deploy/airbyte/README.md)"
fi
