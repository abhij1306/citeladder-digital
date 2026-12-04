#!/usr/bin/env bash
set -euo pipefail

usage() {
  cat <<'USAGE'
Usage: deploy/test/install-in-container.sh [--non-interactive] [--keep]

Runs deploy/install.sh --non-interactive in a fresh Ubuntu container (domain citeladder.test,
no tunnel) against this host's Docker daemon, runs it a second time to prove it is idempotent,
smoke-tests the Console through Caddy, then runs deploy/uninstall.sh --purge.

Environment: INSTALL_TEST_ENGINES (default mail), INSTALL_TEST_PROJECT (default clinstall),
INSTALL_TEST_PORT_BASE (default 38000), EXTRA_CA_FILE (CA bundle for TLS-intercepting proxies).
USAGE
}

keep=false
while [[ $# -gt 0 ]]; do
  case "$1" in
    --non-interactive) shift ;;
    --keep) keep=true; shift ;;
    -h | --help) usage; exit 0 ;;
    *) usage >&2; exit 2 ;;
  esac
done

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=deploy/lib/common.sh
source "$root/deploy/lib/common.sh"

project="${INSTALL_TEST_PROJECT:-clinstall}"
base="${INSTALL_TEST_PORT_BASE:-38000}"
image="$(env_get "$root/deploy/versions.env" UBUNTU_IMAGE)"
ca="${EXTRA_CA_FILE:-}"
work="$(mktemp -d /tmp/clinstall.XXXXXX)"
chmod 755 "$work"

cleanup() {
  if [[ "$keep" == false ]]; then
    COMPOSE_PROFILES='*' docker compose --project-name "$project" -f "$root/deploy/compose.apps.yaml" \
      --env-file "$root/deploy/versions.env" --env-file "$root/deploy/test/apps.ci.env" \
      down --volumes --remove-orphans >/dev/null 2>&1 || true
    rm -rf "$work"
  fi
}
trap cleanup EXIT

cat >"$work/install.env" <<EOF
BASE_DOMAIN=citeladder.test
ADMIN_EMAIL=admin@citeladder.test
ENGINES=${INSTALL_TEST_ENGINES:-mail}
COMPOSE_PROJECT_NAME=$project
WAIT_TIMEOUT=1200
EXTRA_CA_FILE=$ca
SMTP_HOST=smtp.citeladder.test
CF_ACCESS_TEAM_DOMAIN=citeladder-test.cloudflareaccess.com
CF_ACCESS_AUD=citeladder-test-aud
SMTP_PORT=2525
SMTP_FROM=CiteLadder <news@citeladder.test>
CADDY_LOCAL_PORT=$((base + 80))
LISTMONK_LOCAL_PORT=$((base + 90))
N8N_LOCAL_PORT=$((base + 78))
TWENTY_LOCAL_PORT=$((base + 20))
CHATWOOT_LOCAL_PORT=$((base + 30))
POSTIZ_LOCAL_PORT=$((base + 7))
METABASE_LOCAL_PORT=$((base + 40))
EOF

cat >"$work/run.sh" <<'EOF'
set -euo pipefail
if [[ -n "${CA:-}" ]]; then
  apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq ca-certificates >/dev/null
  cp "$CA" /usr/local/share/ca-certificates/extra-ca.crt
  update-ca-certificates >/dev/null
fi
install=(bash "$ROOT/deploy/install.sh" --non-interactive --config "$WORK/install.env" --dir "$WORK/opt")
echo "== install (first run)"
"${install[@]}"
echo "== install (second run, idempotent)"
"${install[@]}"
echo "== upgrade"
bash "$ROOT/deploy/upgrade.sh" --non-interactive --dir "$WORK/opt"
compgen -G "$WORK/opt/backups/pre-upgrade-*.sql.gz" >/dev/null
echo "== smoke test"
CITELADDER_DIR="$WORK/opt" bash "$ROOT/deploy/apps.sh" ps --format '{{.Service}} {{.Status}}'
port="$(sed -n 's/^CADDY_LOCAL_PORT=//p' "$WORK/opt/.env" | tr -d "'")"
curl -fsS "http://127.0.0.1:$port/healthz"
echo
status() { curl -s -o /dev/null -w '%{http_code}' -H "Host: $1.citeladder.test" "http://127.0.0.1:$port/"; }
for site in console mail; do
  code="$(status "$site")"
  echo "$site via caddy: HTTP $code"
  [[ "$code" -lt 500 && "$code" != 000 && "$code" != 421 ]]
done
[[ "$(status unknown)" == 421 ]]
sql() { CITELADDER_DIR="$WORK/opt" bash "$ROOT/deploy/apps.sh" exec postgres psql -U postgres -d citeladder -Atc "$1"; }
[[ "$(sql "select role from core.users where email = 'admin@citeladder.test'")" == admin ]]
echo "install admin: admin@citeladder.test"
[[ "$(sql "select pg_get_userbyid(datdba) from pg_database where datname = 'listmonk'")" == listmonk ]]
[[ "$(sql "select has_schema_privilege('listmonk', 'core', 'usage')")" == f ]]
echo "listmonk runs as its own database role"
CITELADDER_DIR="$WORK/opt" bash "$ROOT/deploy/apps.sh" exec worker node src/bin/secrets.ts list | grep -q '^LISTMONK_API_TOKEN updated '
echo "engine tokens sealed in the encrypted store"
api="$(sed -n 's/^LISTMONK_API_USER=//p; s/^LISTMONK_API_TOKEN=//p' "$WORK/opt/.env" | tr -d "'" | paste -sd: -)"
mail_port="$(sed -n 's/^LISTMONK_LOCAL_PORT=//p' "$WORK/opt/.env" | tr -d "'")"
smtp="$(curl -fsS --retry 10 --retry-all-errors --retry-delay 2 -H "Authorization: token $api" "http://127.0.0.1:$mail_port/api/settings" | jq -r '.data.smtp[0].host')"
echo "listmonk smtp host: $smtp"
[[ "$smtp" == smtp.citeladder.test ]]
mkdir -p "$WORK/other" && touch "$WORK/other/.env"
bash "$ROOT/deploy/uninstall.sh" --purge --non-interactive --dir "$WORK/other"
[[ -f "$WORK/other/.env" ]]
[[ "$(stat -c %a "$WORK/opt/.env")" == 600 ]]
echo "== uninstall --purge"
bash "$ROOT/deploy/uninstall.sh" --purge --non-interactive --dir "$WORK/opt"
[[ ! -e "$WORK/opt" ]]
echo "== install test passed"
EOF

mounts=(-v /var/run/docker.sock:/var/run/docker.sock -v "$root:$root:ro" -v "$work:$work")
if [[ -n "$ca" ]]; then mounts+=(-v "$ca:$ca:ro"); fi
log "running install.sh in $image (project $project, engines ${INSTALL_TEST_ENGINES:-mail})"
docker run --rm --network host "${mounts[@]}" -e ROOT="$root" -e WORK="$work" -e CA="$ca" \
  "$image" bash "$work/run.sh"
