#!/usr/bin/env bash

CITELADDER_MARKER=.citeladder-install
export CITELADDER_MARKER

dedicated_dir() {
  local dir="$1" home
  home="$(realpath -m "${HOME:-/root}")"
  [[ "$dir" == /*/* ]] || return 1
  [[ "$dir" != /home/* || "$dir" == /home/*/* ]] || return 1
  [[ "$home/" != "$dir/"* ]] || return 1
  case "$dir" in
    /usr/* | /etc/* | /bin/* | /sbin/* | /lib*/* | /boot/* | /proc/* | /sys/* | /dev/* | /run/* | /var/lib/docker*) return 1 ;;
    *) return 0 ;;
  esac
}

install_dir() { printf '%s' "${CITELADDER_DIR:-/opt/citeladder-digital}"; }
CITELADDER_ENGINE_PROFILES=(mail flows crm wa social bi)
CITELADDER_APP_PACKAGES=(console:apps/console worker:services/worker actions-mcp:services/actions-mcp warehouse-mcp:services/warehouse-mcp platform-mcp:services/platform-mcp)

log() { printf '==> %s\n' "$*"; }
warn() { printf 'warning: %s\n' "$*" >&2; }
die() {
  printf 'error: %s\n' "$*" >&2
  exit 1
}

env_get() {
  local file="$1" name="$2"
  [[ -f "$file" ]] || return 0
  sed -n "s/^${name}=//p" "$file" | tail -n 1 | sed "s/^\"\(.*\)\"$/\1/; s/^'\(.*\)'$/\1/"
}

env_set() {
  local file="$1" name="$2" value="$3" tmp
  [[ "$value" != *[$'\n'\'\\]* ]] || die "$name must be one line without quotes or backslashes"
  touch "$file"
  chmod 600 "$file"
  tmp="$(mktemp "$file.XXXXXX")"
  awk -v key="$name" -v line="$name='$value'" '
    index($0, key "=") == 1 { if (!done) print line; done = 1; next }
    { print }
    END { if (!done) print line }
  ' "$file" >"$tmp"
  chmod 600 "$tmp"
  mv "$tmp" "$file"
}

random_hex() {
  openssl rand -hex "${1:-32}"
}

CITELADDER_ENGINE_DB_ROLES=(listmonk n8n twenty chatwoot postiz metabase temporal)
CITELADDER_WAREHOUSE_READER=warehouse_reader
CITELADDER_TOKEN_PREFIXES='META|GOOGLE_ADS|SHOPIFY|GA4|LISTMONK|CHATWOOT|N8N|TWENTY|POSTIZ|WHATSAPP|CITELADDER|FLIPKART|AMAZON|SEARCHAPI'
CITELADDER_CLIENT_SETTING_PREFIXES='META_AD_ACCOUNT|META_PAGE_ID|N8N_FLOW_SETTINGS|N8N_FLOW_CREDENTIALS|CHATWOOT_ACCOUNT_ID|GOOGLE_ADS_CUSTOMER_ID|GA4_PROPERTY_ID|CITELADDER_PROJECT_ID|FLIPKART_APP_ID|AMAZON_ADS_PROFILE_ID'

ensure_engine_db_passwords() {
  local env_file="$1" role key
  for role in "${CITELADDER_ENGINE_DB_ROLES[@]}"; do
    key="ENGINE_DB_PASSWORD_${role^^}"
    [[ -n "$(env_get "$env_file" "$key")" ]] || env_set "$env_file" "$key" "$(random_hex 32)"
  done
  [[ -n "$(env_get "$env_file" WAREHOUSE_READER_PASSWORD)" ]] || env_set "$env_file" WAREHOUSE_READER_PASSWORD "$(random_hex 32)"
}

metabase_warehouse_settings() {
  local env_file="$1"
  [[ -n "$(env_get "$env_file" METABASE_WAREHOUSE_HOST)" ]] || env_set "$env_file" METABASE_WAREHOUSE_HOST postgres
  [[ -n "$(env_get "$env_file" METABASE_WAREHOUSE_DB)" ]] || env_set "$env_file" METABASE_WAREHOUSE_DB citeladder
  env_set "$env_file" METABASE_WAREHOUSE_USER "$CITELADDER_WAREHOUSE_READER"
  env_set "$env_file" METABASE_WAREHOUSE_PASSWORD "$(env_get "$env_file" WAREHOUSE_READER_PASSWORD)"
}

public_sealing_key() {
  local env_file="$1" version public
  version="$(env_get "$env_file" APP_VERSION)"
  public="$(APP_ENCRYPTION_KEY="$(env_get "$env_file" APP_ENCRYPTION_KEY)" docker run --rm --network none \
    --env APP_ENCRYPTION_KEY "citeladder/db:${version:-local}" node src/bin/sealing-key.ts)" || return 1
  [[ "$public" =~ ^[A-Za-z0-9_-]{43}$ ]] || return 1
  env_set "$env_file" SECRETS_PUBLIC_KEY "$public"
}

store_platform_tokens() {
  local root="$1" env_file="$2" sealed changed
  [[ ",$(env_get "$env_file" COMPOSE_PROFILES)," == *,worker,* ]] || return 0
  log "sealing engine and platform tokens into the encrypted store"
  if grep -qE '^MEDIA_GENERATOR_[A-Z0-9_]+=.' "$env_file"; then
    warn "MEDIA_GENERATOR_* in $env_file is not sealed: pipe it to media-generator.ts token in the worker and delete it from $env_file"
  fi
  sealed="$({ grep -E "^(${CITELADDER_TOKEN_PREFIXES})_" "$env_file" || true; } |
    bash "$root/deploy/apps.sh" exec worker node src/bin/secrets.ts import)" || return 1
  changed="$(grep -cE ' (created|rotated)$' <<<"$sealed" || true)"
  if ((changed > 0)); then
    log "restarting the worker to load $changed new or rotated tokens"
    bash "$root/deploy/apps.sh" restart worker || return 1
  fi
}

client_settings() {
  local env_file="$1" out="$2" tmp lock
  exec {lock}<"$env_file"
  flock "$lock"
  tmp="$(mktemp "$out.XXXXXX")"
  chmod 600 "$tmp"
  { grep -E "^(${CITELADDER_CLIENT_SETTING_PREFIXES})_[A-Z0-9_]+=" "$env_file" || true; } >"$tmp"
  mv "$tmp" "$out"
  exec {lock}<&-
}

app_profiles() {
  local root="$1" entry
  for entry in "${CITELADDER_APP_PACKAGES[@]}"; do
    if [[ -f "$root/${entry#*:}/package.json" ]]; then printf '%s\n' "${entry%%:*}"; fi
  done
}

compose_profiles() {
  local root="$1" engines="$2" tunnel="$3" profiles
  profiles="$(app_profiles "$root" | paste -sd, -)"
  if [[ -n "$engines" ]]; then profiles="${profiles:+$profiles,}$engines"; fi
  if [[ "$tunnel" == true ]]; then profiles="${profiles:+$profiles,}tunnel"; fi
  printf '%s' "$profiles"
}

refresh_profiles() {
  local root="$1" env_file="$2" tunnel=false
  if [[ -n "$(env_get "$env_file" CLOUDFLARE_TUNNEL_TOKEN)" ]]; then tunnel=true; fi
  env_set "$env_file" COMPOSE_PROFILES "$(compose_profiles "$root" "$(env_get "$env_file" ENGINES)" "$tunnel")"
  engine_links "$env_file"
}

engine_links() {
  local env_file="$1" engines link profile url
  engines=",$(env_get "$env_file" ENGINES),"
  for link in LISTMONK:mail N8N:flows POSTIZ:social; do
    profile="${link#*:}"
    url=""
    if [[ "$engines" == *",$profile,"* ]]; then url="https://$profile.$(env_get "$env_file" BASE_DOMAIN)"; fi
    env_set "$env_file" "${link%%:*}_PUBLIC_URL" "$url"
  done
}

validate_engines() {
  local list="$1" name known engine names
  [[ -n "$list" ]] || return 0
  IFS=, read -r -a names <<<"$list"
  for name in "${names[@]}"; do
    known=false
    for engine in "${CITELADDER_ENGINE_PROFILES[@]}"; do
      if [[ "$name" == "$engine" ]]; then known=true; fi
    done
    [[ "$known" == true ]] || die "unknown engine profile: $name (use ${CITELADDER_ENGINE_PROFILES[*]})"
  done
}

slack_alert() {
  local env_file="$1" text="$2" url
  url="${SLACK_WEBHOOK_URL:-$(env_get "$env_file" SLACK_WEBHOOK_URL)}"
  if [[ -z "$url" ]]; then
    warn "SLACK_WEBHOOK_URL is not set; alert not sent: $text"
    return 0
  fi
  jq -cn --arg text "$text" '{text: $text}' |
    curl -fsS --max-time 20 -X POST -H 'Content-Type: application/json' --data-binary @- "$url" >/dev/null ||
    warn "could not post the Slack alert: $text"
}

app_version() {
  local root="$1" sha
  sha="$(git -C "$root" rev-parse --short=12 HEAD 2>/dev/null || true)"
  if [[ -n "$sha" ]]; then printf '%s' "$sha"; else date -u +%Y%m%d%H%M%S; fi
}
