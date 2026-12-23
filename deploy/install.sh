#!/usr/bin/env bash
set -euo pipefail

usage() {
  cat <<'USAGE'
Usage: sudo deploy/install.sh [--non-interactive] [--config <install.env>] [--dir <path>]
                              [--engines <list>] [--with-airbyte] [--single-host]

Installs CiteLadder Digital on this apps host. Safe to re-run: kept settings and generated
secrets are reused, and only missing values are asked for or generated.

  --non-interactive  Never prompt; read settings from the environment and --config.
  --config <file>    KEY=VALUE settings (see deploy/install.env.example).
  --dir <path>       Install directory holding .env (default /opt/citeladder-digital).
  --engines <list>   Comma-separated engine profiles (default mail,flows,crm,wa,social,bi).
  --with-airbyte     Install Airbyte on this host as well.
  --single-host      Apps and Airbyte on one host (implies --with-airbyte).
USAGE
}

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# shellcheck source=deploy/lib/common.sh
source "$root/deploy/lib/common.sh"

interactive=true
config=""
dir="$(install_dir)"
engines_arg=""
with_airbyte=false
while [[ $# -gt 0 ]]; do
  case "$1" in
    --) shift ;;
    --non-interactive) interactive=false; shift ;;
    --config) [[ $# -ge 2 ]] || { usage >&2; exit 2; }; config="$2"; shift 2 ;;
    --dir) [[ $# -ge 2 ]] || { usage >&2; exit 2; }; dir="$2"; shift 2 ;;
    --engines) [[ $# -ge 2 ]] || { usage >&2; exit 2; }; engines_arg="$2"; shift 2 ;;
    --with-airbyte | --single-host) with_airbyte=true; shift ;;
    -h | --help) usage; exit 0 ;;
    *) printf 'unknown argument: %s\n' "$1" >&2; usage >&2; exit 2 ;;
  esac
done
if [[ ! -t 0 ]]; then interactive=false; fi
if [[ -n "$config" && ! -f "$config" ]]; then die "config file not found: $config"; fi
env_file="$dir/.env"

check_host() {
  local cpus mem_mb disk_gb
  [[ -r /etc/os-release ]] || die "cannot read /etc/os-release"
  # shellcheck source=/dev/null
  source /etc/os-release
  [[ "${ID:-}" == ubuntu ]] || die "Ubuntu 22.04 or 24.04 is required (found ${ID:-unknown})"
  case "${VERSION_ID:-}" in
    22.04 | 24.04) ;;
    *) warn "Ubuntu ${VERSION_ID:-unknown} is untested; 22.04 and 24.04 are supported" ;;
  esac
  cpus="$(nproc)"
  mem_mb="$(awk '/^MemTotal:/ { print int($2 / 1024) }' /proc/meminfo)"
  mkdir -p "$dir"
  disk_gb="$(df -BG --output=avail "$dir" | tail -n 1 | tr -dc 0-9)"
  log "host: ${cpus} vCPU, ${mem_mb} MiB RAM, ${disk_gb} GB free"
  if ((cpus < 2 || mem_mb < 3800 || disk_gb < 10)); then die "at least 2 vCPU, 4 GB RAM and 10 GB free disk are needed"; fi
  if ((cpus < 8 || mem_mb < 30000 || disk_gb < 200)); then warn "8 vCPU, 32 GB RAM and 200 GB disk are recommended"; fi
}

apt_install() {
  [[ $EUID -eq 0 ]] || die "missing packages ($*): re-run as root to install them"
  DEBIAN_FRONTEND=noninteractive apt-get update -q
  DEBIAN_FRONTEND=noninteractive apt-get install -y -q --no-install-recommends "$@"
}

ensure_tools() {
  local missing=() tool
  for tool in curl jq openssl gpg; do
    command -v "$tool" >/dev/null || missing+=("$tool")
  done
  if [[ ${#missing[@]} -gt 0 ]]; then apt_install ca-certificates curl jq openssl gnupg; fi
}

ensure_docker() {
  if ! docker compose version >/dev/null 2>&1 || ! docker buildx version >/dev/null 2>&1; then
    install_docker
  fi
  if ! docker info >/dev/null 2>&1 && [[ $EUID -eq 0 ]] && command -v systemctl >/dev/null; then
    systemctl enable --now docker
  fi
  docker info >/dev/null 2>&1 || die "the Docker daemon is not reachable"
  log "Docker $(docker version --format '{{.Server.Version}}') is running"
}

install_docker() {
  local packages=(docker-ce-cli docker-buildx-plugin docker-compose-plugin) codename arch
  [[ $EUID -eq 0 ]] || die "Docker Engine with the compose plugin is missing: re-run as root to install it"
  log "installing Docker Engine and the compose plugin from download.docker.com"
  codename="$(sed -n 's/^VERSION_CODENAME=//p' /etc/os-release)"
  arch="$(dpkg --print-architecture)"
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL --proto '=https' --tlsv1.2 https://download.docker.com/linux/ubuntu/gpg | gpg --dearmor --yes -o /etc/apt/keyrings/docker.gpg
  chmod a+r /etc/apt/keyrings/docker.gpg
  printf 'deb [arch=%s signed-by=/etc/apt/keyrings/docker.gpg] https://download.docker.com/linux/ubuntu %s stable\n' \
    "$arch" "$codename" >/etc/apt/sources.list.d/docker.list
  if [[ ! -S /var/run/docker.sock ]]; then packages+=(docker-ce containerd.io); fi
  apt_install "${packages[@]}"
}

setting() {
  local name="$1" value="${!1:-}"
  if [[ -z "$value" && -n "$config" ]]; then value="$(env_get "$config" "$name")"; fi
  if [[ -z "$value" ]]; then value="$(env_get "$env_file" "$name")"; fi
  printf '%s' "$value"
}

ask() {
  local name="$1" prompt="$2" kind="$3" value
  value="$(setting "$name")"
  if [[ -z "$value" && "$interactive" == true ]]; then
    if [[ "$kind" == secret ]]; then
      read -r -s -p "$prompt: " value
      printf '\n'
    else
      read -r -p "$prompt: " value
    fi
  fi
  if [[ -z "$value" && "$kind" == required ]]; then die "$name is required ($prompt)"; fi
  env_set "$env_file" "$name" "$value"
}

keep_secret() {
  local name="$1" fallback="$2" value
  value="$(env_get "$env_file" "$name")"
  if [[ -z "$value" ]]; then value="$(setting "$name")"; fi
  env_set "$env_file" "$name" "${value:-$fallback}"
}

keep_or() {
  local name="$1" fallback="$2" value
  value="$(setting "$name")"
  env_set "$env_file" "$name" "${value:-$fallback}"
}

ingest_mode() {
  local key
  [[ "$(env_get "$env_file" INGEST_MODE)" == airbyte ]] || return 0
  for key in AIRBYTE_API_BASE AIRBYTE_CLIENT_ID AIRBYTE_CLIENT_SECRET AIRBYTE_CONNECTIONS; do
    if [[ -z "$(env_get "$env_file" "$key")" ]]; then
      warn "INGEST_MODE=airbyte needs $key; the worker keeps the fixture loader until it is set (deploy/airbyte/README.md)"
      env_set "$env_file" INGEST_MODE fixture
      return 0
    fi
  done
}

write_settings() {
  local domain engines key runtime
  install -d -m 700 "$dir"
  touch "$dir/$CITELADDER_MARKER" "$env_file"
  chmod 600 "$env_file"
  ask BASE_DOMAIN "Base domain, e.g. marketing.example.com" required
  domain="$(env_get "$env_file" BASE_DOMAIN)"
  [[ "$domain" =~ ^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$ ]] || die "invalid base domain: $domain"
  ask ADMIN_EMAIL "Admin email" required
  [[ "$(env_get "$env_file" ADMIN_EMAIL)" =~ ^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$ ]] ||
    die "invalid admin email: $(env_get "$env_file" ADMIN_EMAIL)"
  ask CLOUDFLARE_TUNNEL_TOKEN "Cloudflare Tunnel token (empty: no tunnel)" secret
  ask CF_ACCESS_TEAM_DOMAIN "Cloudflare Access team domain, e.g. your-team.cloudflareaccess.com" optional
  ask CF_ACCESS_AUD "Cloudflare Access application AUD tag" optional
  ask ANTHROPIC_API_KEY "Model provider API key, ANTHROPIC_API_KEY (empty: fake agent runtime)" secret
  ask SMTP_HOST "SMTP host for Listmonk" optional
  ask SMTP_PORT "SMTP port" optional
  ask SMTP_USERNAME "SMTP user name" optional
  ask SMTP_PASSWORD "SMTP password" secret
  ask SMTP_FROM "SMTP from address" optional
  ask BACKUP_S3_ENDPOINT "Backup bucket endpoint (S3-compatible)" optional
  ask BACKUP_S3_BUCKET "Backup bucket name" optional
  ask BACKUP_S3_ACCESS_KEY_ID "Backup bucket access key id" optional
  ask BACKUP_S3_SECRET_ACCESS_KEY "Backup bucket secret access key" secret
  ask BACKUP_S3_REGION "Backup bucket region (empty: us-east-1)" optional
  ask SLACK_WEBHOOK_URL "Slack incoming webhook URL for alerts (empty: no alerts)" secret

  for key in POSTGRES_PASSWORD REDIS_PASSWORD APP_ENCRYPTION_KEY CREATOR_CONTACT_KEY CONTACT_KEY_SECRET MCP_RUN_TOKEN_SECRET N8N_ENCRYPTION_KEY TWENTY_APP_SECRET POSTIZ_JWT_SECRET; do
    keep_secret "$key" "$(random_hex 32)"
  done
  ensure_engine_db_passwords "$env_file"
  keep_secret CHATWOOT_SECRET_KEY_BASE "$(random_hex 64)"
  keep_secret ENGINE_ADMIN_PASSWORD "Cl-$(random_hex 16)-A1!"
  keep_or ENGINE_ADMIN_USER citeladder
  keep_or ENGINE_ADMIN_EMAIL "$(env_get "$env_file" ADMIN_EMAIL)"

  engines="${engines_arg:-$(setting ENGINES)}"
  engines="${engines:-mail,flows,crm,wa,social,bi}"
  validate_engines "$engines"
  env_set "$env_file" ENGINES "$engines"
  runtime="${AGENT_RUNTIME:-}"
  if [[ -z "$runtime" && -n "$config" ]]; then runtime="$(env_get "$config" AGENT_RUNTIME)"; fi
  if [[ -z "$runtime" && -n "$(env_get "$env_file" ANTHROPIC_API_KEY)" ]]; then runtime=managed; fi
  env_set "$env_file" AGENT_RUNTIME "${runtime:-fake}"
  if [[ "${runtime:-fake}" == managed && -n "$(env_get "$env_file" CLOUDFLARE_TUNNEL_TOKEN)" ]]; then
    keep_or ACTIONS_MCP_URL "https://mcp.$domain/actions/mcp"
    keep_or WAREHOUSE_MCP_URL "https://mcp.$domain/warehouse/mcp"
    keep_or PLATFORM_MCP_URL "https://mcp.$domain/platform"
  fi
  for key in BACKUP_S3_PREFIX BACKUP_KEEP_DAYS BACKUP_LOCAL_DIR AIRBYTE_API_BASE AIRBYTE_CLIENT_ID AIRBYTE_WORKSPACE_ID \
    AIRBYTE_CONNECTIONS AIRBYTE_LINK_ADDRESS; do
    keep_or "$key" ""
  done
  keep_secret AIRBYTE_CLIENT_SECRET ""
  keep_or AIRBYTE_LINK_PORT 55432
  keep_or INGEST_MODE fixture
  ingest_mode
  keep_or COMPOSE_PROJECT_NAME citeladder
  keep_or WAIT_TIMEOUT 1800
  keep_or EXTRA_CA_FILE ""
  keep_or CADDY_LOCAL_PORT 8080
  local engine port
  for engine in LISTMONK:9000 N8N:5678 TWENTY:3020 CHATWOOT:3030 POSTIZ:4007 METABASE:3040; do
    keep_or "${engine%%:*}_LOCAL_PORT" "${engine#*:}"
    port="$(env_get "$env_file" "${engine%%:*}_LOCAL_PORT")"
    env_set "$env_file" "${engine%%:*}_BASE_URL" "http://127.0.0.1:$port"
  done
  metabase_warehouse_settings "$env_file"
  env_set "$env_file" APP_VERSION "$(app_version "$root")"
  refresh_profiles "$root" "$env_file"
  cp "$root/deploy/versions.env" "$dir/versions.env"
  chmod 600 "$dir/versions.env"
}

start_stack() {
  local engines
  export CITELADDER_DIR="$dir"
  log "building CiteLadder images (version $(env_get "$env_file" APP_VERSION))"
  bash "$root/deploy/apps.sh" build
  public_sealing_key "$env_file" || die "SECRETS_PUBLIC_KEY could not be made from APP_ENCRYPTION_KEY"
  log "pulling pinned engine images"
  bash "$root/deploy/apps.sh" pull --quiet
  log "starting $(env_get "$env_file" COMPOSE_PROFILES) and waiting for health (migrations run first)"
  bash "$root/deploy/apps.sh" up ||
    die "the service named above did not start. Read why with: sudo CITELADDER_DIR=$dir deploy/apps.sh logs --tail 50 <service>. Then run sudo deploy/install.sh --dir $dir again; it keeps its settings"
  IFS=, read -r -a engines <<<"$(env_get "$env_file" ENGINES)"
  if [[ ${#engines[@]} -gt 0 ]]; then
    log "bootstrapping engines: ${engines[*]}"
    ENGINE_EXEC_SCRIPT="$root/deploy/apps.sh" \
      bash "$root/deploy/engines/bootstrap.sh" "${engines[@]}" --env-file "$env_file" --non-interactive
  fi
  if [[ ",$(env_get "$env_file" ENGINES)," == *,mail,* && -n "$(env_get "$env_file" SMTP_HOST)" ]]; then listmonk_smtp; fi
  store_platform_tokens "$root" "$env_file"
}

listmonk_smtp() {
  local url auth settings
  url="$(env_get "$env_file" LISTMONK_BASE_URL)"
  auth="Authorization: token $(env_get "$env_file" LISTMONK_API_USER):$(env_get "$env_file" LISTMONK_API_TOKEN)"
  settings="$(curl -fsS -H "$auth" "$url/api/settings" | jq -c '.data')"
  settings="$(jq -c --arg host "$(env_get "$env_file" SMTP_HOST)" --arg port "$(env_get "$env_file" SMTP_PORT)" \
    --arg user "$(env_get "$env_file" SMTP_USERNAME)" --arg password "$(env_get "$env_file" SMTP_PASSWORD)" \
    --arg from "$(env_get "$env_file" SMTP_FROM)" '
    .smtp = [(.smtp[0] // {}) + {enabled: true, host: $host, port: (($port | select(. != "")) // "587" | tonumber),
      auth_protocol: (if $user == "" then "none" else "login" end), username: $user, password: $password,
      tls_type: "STARTTLS", tls_skip_verify: false, max_conns: 10, idle_timeout: "15s", wait_timeout: "5s",
      max_msg_retries: 2, email_headers: [], hello_hostname: ""}]
    | if $from == "" then . else .["app.from_email"] = $from end' <<<"$settings")"
  curl -fsS -X PUT -H "$auth" -H 'Content-Type: application/json' --data-binary @- "$url/api/settings" <<<"$settings" >/dev/null
  log "Listmonk sends through $(env_get "$env_file" SMTP_HOST)"
}

optional_parts() {
  if [[ "$with_airbyte" == true ]]; then
    bash "$root/deploy/airbyte/install-airbyte.sh" --non-interactive --dir "$dir"
  fi
  bash "$root/deploy/monitoring/provision.sh" --non-interactive --dir "$dir" ||
    warn "Uptime Kuma was not provisioned; re-run deploy/monitoring/provision.sh"
  if [[ $EUID -eq 0 ]]; then
    bash "$root/deploy/backup/install-timer.sh" --non-interactive --dir "$dir"
  else
    warn "not root: no backup timers installed; run sudo deploy/backup/install-timer.sh --dir $dir"
  fi
}

summary() {
  local domain site sites engines
  domain="$(env_get "$env_file" BASE_DOMAIN)"
  engines="$(env_get "$env_file" ENGINES)"
  IFS=, read -r -a sites <<<"console${engines:+,$engines},status"
  log "CiteLadder Digital is running. Settings: $env_file"
  for site in "${sites[@]}"; do printf '    https://%s.%s\n' "$site" "$domain"; done
  if [[ -z "$(env_get "$env_file" CLOUDFLARE_TUNNEL_TOKEN)" ]]; then
    warn "no Cloudflare Tunnel token: the sites are reachable only on 127.0.0.1:$(env_get "$env_file" CADDY_LOCAL_PORT)"
  fi
  printf 'Next: set the Cloudflare Access policies (deploy/cloudflared/README.md), then connect Shopify, ads and WhatsApp in Console > Connections.\n'
}

check_host
ensure_tools
ensure_docker
write_settings
start_stack
optional_parts
summary
