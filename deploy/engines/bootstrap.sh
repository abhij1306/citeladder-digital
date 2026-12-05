#!/usr/bin/env bash
set -euo pipefail

usage() {
  cat <<'USAGE'
Usage: deploy/engines/bootstrap.sh <engine>... [--client <slug>]... [--env-file <path>] [--non-interactive]

Engines (or their profiles): listmonk (mail), n8n (flows), twenty (crm), chatwoot (wa),
postiz (social), metabase (bi), or all. The engine must be running and healthy.

For each engine: create the admin user and an API credential (kept while it still works),
then for each --client create that client's container: a Listmonk list and an n8n tag
"client:<slug>", a Twenty workspace, a Chatwoot account, a Postiz organisation and a
Metabase collection. Credentials are written to the env file (default .env, mode 600).
Client ids follow the Console ([a-z0-9_], 2 to 32 characters); the Twenty workspace name
uses hyphens for underscores.
Safe to re-run.

Environment: ENGINE_ADMIN_USER, ENGINE_ADMIN_EMAIL, ENGINE_ADMIN_PASSWORD, <ENGINE>_BASE_URL,
METABASE_WAREHOUSE_* and DEV_*_PORT, read from the env file when not set. ENGINE_EXEC_SCRIPT
(default deploy/stack.sh) runs "exec" in engine containers; install.sh sets deploy/apps.sh.
USAGE
}

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
env_file="$root/.env"
engines=()
clients=()

while [[ $# -gt 0 ]]; do
  case "$1" in
    --) shift ;;
    --client)
      [[ $# -ge 2 ]] || { usage >&2; exit 2; }
      clients+=("$2")
      shift 2
      ;;
    --env-file)
      [[ $# -ge 2 ]] || { usage >&2; exit 2; }
      env_file="$2"
      shift 2
      ;;
    --non-interactive) shift ;;
    -h | --help) usage; exit 0 ;;
    all) engines+=(listmonk n8n twenty chatwoot postiz metabase); shift ;;
    listmonk | mail) engines+=(listmonk); shift ;;
    n8n | flows) engines+=(n8n); shift ;;
    twenty | crm) engines+=(twenty); shift ;;
    chatwoot | wa) engines+=(chatwoot); shift ;;
    postiz | social) engines+=(postiz); shift ;;
    metabase | bi) engines+=(metabase); shift ;;
    *) printf 'unknown argument: %s\n' "$1" >&2; usage >&2; exit 2 ;;
  esac
done

[[ ${#engines[@]} -gt 0 ]] || { usage >&2; exit 2; }
for tool in curl jq; do
  command -v "$tool" >/dev/null || { printf '%s is not installed\n' "$tool" >&2; exit 1; }
done
client_pattern='^[a-z0-9_]{2,32}$'
for slug in "${clients[@]}"; do
  [[ "$slug" =~ $client_pattern ]] || { printf 'invalid client slug: %s (use %s, as in the Console)\n' "$slug" "$client_pattern" >&2; exit 2; }
done

touch "$env_file"
chmod 600 "$env_file"

log() { printf '[%s] %s\n' "$1" "$2"; }
die() { printf '[%s] error: %s\n' "$1" "$2" >&2; exit 1; }

file_value() {
  local name="$1"
  sed -n "s/^${name}=//p" "$env_file" | tail -n 1 | sed "s/^\"\(.*\)\"$/\1/; s/^'\(.*\)'$/\1/"
}

setting() {
  local name="$1" fallback="$2" value
  value="${!name:-}"
  if [[ -z "$value" ]]; then value="$(file_value "$name")"; fi
  printf '%s' "${value:-$fallback}"
}

store() {
  local name="$1" value="$2" tmp
  [[ -n "$value" && "$value" != null ]] || die bootstrap "no value to store for $name"
  tmp="$(mktemp "$env_file.XXXXXX")"
  awk -v key="$name" -v line="$name=$value" '
    BEGIN { done = 0 }
    index($0, key "=") == 1 { if (!done) print line; done = 1; next }
    { print }
    END { if (!done) print line }
  ' "$env_file" >"$tmp"
  chmod 600 "$tmp"
  mv "$tmp" "$env_file"
}

suffix() {
  local slug="$1"
  printf '%s' "${slug^^}"
}

host_name() {
  local slug="$1"
  printf '%s' "${slug//_/-}"
}

json=(-H 'Content-Type: application/json')
response=""
status=""

call() {
  local method="$1" url="$2" output
  shift 2
  output="$(curl -sS -X "$method" -H 'Accept: application/json' "$@" -w '\n%{http_code}' "$url")"
  status="${output##*$'\n'}"
  response="${output%$'\n'*}"
}

ok() {
  [[ "$status" =~ ^2 ]]
}

expect() {
  local engine="$1" step="$2"
  ok || die "$engine" "$step returned HTTP $status: ${response:0:300}"
}

admin_user="$(setting ENGINE_ADMIN_USER citeladder)"
admin_email="$(setting ENGINE_ADMIN_EMAIL admin@citeladder.invalid)"
admin_password="$(setting ENGINE_ADMIN_PASSWORD 'Dev-only-Admin-pass-1!')"

listmonk_url="$(setting LISTMONK_BASE_URL "http://127.0.0.1:$(setting DEV_LISTMONK_PORT 9000)")"
n8n_url="$(setting N8N_BASE_URL "http://127.0.0.1:$(setting DEV_N8N_PORT 5678)")"
twenty_url="$(setting TWENTY_BASE_URL "http://127.0.0.1:$(setting DEV_TWENTY_PORT 3020)")"
chatwoot_url="$(setting CHATWOOT_BASE_URL "http://127.0.0.1:$(setting DEV_CHATWOOT_PORT 3030)")"
postiz_url="$(setting POSTIZ_BASE_URL "http://127.0.0.1:$(setting DEV_POSTIZ_PORT 4007)")"
metabase_url="$(setting METABASE_BASE_URL "http://127.0.0.1:$(setting DEV_METABASE_PORT 3040)")"

listmonk_auth() {
  printf 'Authorization: token %s:%s' "$(file_value LISTMONK_API_USER)" "$(file_value LISTMONK_API_TOKEN)"
}

listmonk_admin() {
  local jar nonce user_id body
  call GET "$listmonk_url/api/health" -H "$(listmonk_auth)"
  if ok; then log listmonk "API token works"; return; fi
  jar="$(mktemp)"
  nonce="$(curl -sS -c "$jar" -b "$jar" "$listmonk_url/admin/login" | sed -n 's/.*name="nonce" value="\([^"]*\)".*/\1/p')"
  call POST "$listmonk_url/admin/login" -c "$jar" -b "$jar" --data-urlencode "nonce=$nonce" \
    --data-urlencode next=/admin --data-urlencode "username=$admin_user" --data-urlencode "password=$admin_password"
  [[ "$status" == 302 ]] || die listmonk "admin login returned HTTP $status"
  call GET "$listmonk_url/api/users" -b "$jar"
  expect listmonk "list users"
  user_id="$(jq -r '.data[] | select(.username == "citeladder-api") | .id' <<<"$response")"
  if [[ -n "$user_id" ]]; then
    call DELETE "$listmonk_url/api/users/$user_id" -b "$jar"
    expect listmonk "delete stale API user"
  fi
  body="$(jq -nc '{username: "citeladder-api", name: "CiteLadder API", type: "api", status: "enabled", user_role_id: 1}')"
  call POST "$listmonk_url/api/users" -b "$jar" "${json[@]}" -d "$body"
  expect listmonk "create API user"
  rm -f "$jar"
  store LISTMONK_API_USER citeladder-api
  store LISTMONK_API_TOKEN "$(jq -r '.data.password' <<<"$response")"
  log listmonk "API user created"
}

listmonk_client() {
  local slug="$1" tag="client:$1" body
  call GET "$listmonk_url/api/lists?per_page=all&tag=$tag" -H "$(listmonk_auth)"
  expect listmonk "list lists"
  if [[ "$(jq --arg t "$tag" '[.data.results[] | select(.tags | index($t))] | length' <<<"$response")" -gt 0 ]]; then
    log listmonk "list for $slug exists"
    return
  fi
  body="$(jq -nc --arg n "$slug" --arg t "$tag" '{name: $n, type: "private", optin: "single", tags: [$t]}')"
  call POST "$listmonk_url/api/lists" -H "$(listmonk_auth)" "${json[@]}" -d "$body"
  expect listmonk "create list"
  log listmonk "list for $slug created"
}

n8n_admin() {
  local jar body scopes
  call GET "$n8n_url/api/v1/tags?limit=1" -H "X-N8N-API-KEY: $(file_value N8N_API_KEY)"
  if ok; then log n8n "API key works"; return; fi
  jar="$(mktemp)"
  body="$(jq -nc --arg e "$admin_email" --arg p "$admin_password" '{email: $e, firstName: "CiteLadder", lastName: "Admin", password: $p}')"
  call GET "$n8n_url/rest/settings"
  expect n8n "read settings"
  if [[ "$(jq -r '.data.userManagement.showSetupOnFirstLoad' <<<"$response")" == true ]]; then
    call POST "$n8n_url/rest/owner/setup" -c "$jar" "${json[@]}" -d "$body"
    expect n8n "owner setup"
    log n8n "owner created"
  fi
  body="$(jq -nc --arg e "$admin_email" --arg p "$admin_password" '{emailOrLdapLoginId: $e, password: $p}')"
  call POST "$n8n_url/rest/login" -c "$jar" -b "$jar" "${json[@]}" -d "$body"
  expect n8n "login"
  call GET "$n8n_url/rest/api-keys/scopes" -b "$jar"
  expect n8n "read API key scopes"
  scopes="$(jq -c '.data' <<<"$response")"
  body="$(jq -nc --argjson s "$scopes" --arg l "citeladder-$(date -u +%Y%m%d%H%M%S)" '{label: $l, scopes: $s, expiresAt: null}')"
  call POST "$n8n_url/rest/api-keys" -b "$jar" "${json[@]}" -d "$body"
  expect n8n "create API key"
  rm -f "$jar"
  store N8N_API_KEY "$(jq -r '.data.rawApiKey' <<<"$response")"
  log n8n "API key created"
}

n8n_client() {
  local slug="$1" tag="client:$1"
  call GET "$n8n_url/api/v1/tags?limit=250" -H "X-N8N-API-KEY: $(file_value N8N_API_KEY)"
  expect n8n "list tags"
  if [[ -n "$(jq -r --arg t "$tag" '.data[] | select(.name == $t) | .id' <<<"$response")" ]]; then
    log n8n "tag for $slug exists"
    return
  fi
  call POST "$n8n_url/api/v1/tags" -H "X-N8N-API-KEY: $(file_value N8N_API_KEY)" "${json[@]}" \
    -d "$(jq -nc --arg t "$tag" '{name: $t}')"
  expect n8n "create tag"
  log n8n "tag for $slug created"
}

twenty_graphql() {
  local token="$1" query="$2" variables="$3" auth=()
  if [[ -n "$token" ]]; then auth=(-H "Authorization: Bearer $token"); fi
  call POST "$twenty_url/metadata" "${auth[@]}" "${json[@]}" \
    -d "$(jq -nc --arg q "$query" --argjson v "$variables" '{query: $q, variables: $v}')"
  expect twenty "graphql"
  if [[ "$(jq 'has("errors")' <<<"$response")" == true ]]; then
    die twenty "$(jq -r '.errors[0].message' <<<"$response")"
  fi
}

twenty_credentials() {
  jq -nc --arg e "$admin_email" --arg p "$admin_password" '{email: $e, password: $p}'
}

twenty_sign_in() {
  twenty_graphql "" "mutation(\$email: String!, \$password: String!) { signIn(email: \$email, password: \$password) { availableWorkspaces { availableWorkspacesForSignIn { id displayName loginToken workspaceUrls { subdomainUrl } } } tokens { accessOrWorkspaceAgnosticToken { token } } } }" "$(twenty_credentials)"
}

twenty_admin() {
  call POST "$twenty_url/metadata" "${json[@]}" \
    -d "$(jq -nc --argjson v "$(twenty_credentials)" '{query: "mutation($email: String!, $password: String!) { signIn(email: $email, password: $password) { tokens { accessOrWorkspaceAgnosticToken { token } } } }", variables: $v}')"
  if ok && [[ "$(jq 'has("errors")' <<<"$response")" == false ]]; then
    log twenty "admin user exists"
    return
  fi
  twenty_graphql "" "mutation(\$email: String!, \$password: String!) { signUp(email: \$email, password: \$password) { tokens { accessOrWorkspaceAgnosticToken { token } } } }" "$(twenty_credentials)"
  log twenty "admin user created"
}

twenty_client() {
  local slug="$1" key_name name workspace login_token origin token role_id key_id expires
  key_name="TWENTY_API_KEY_$(suffix "$slug")"
  name="$(host_name "$slug")"
  call GET "$twenty_url/rest/workspaceMembers?limit=1" -H "Authorization: Bearer $(file_value "$key_name")"
  if ok; then log twenty "workspace for $slug has a working API key"; return; fi
  twenty_sign_in
  workspace="$(jq -c --arg n "$name" '[.data.signIn.availableWorkspaces.availableWorkspacesForSignIn[] | select(.displayName == $n)][0] // empty' <<<"$response")"
  if [[ -z "$workspace" ]]; then
    token="$(jq -r '.data.signIn.tokens.accessOrWorkspaceAgnosticToken.token' <<<"$response")"
    twenty_graphql "$token" "mutation { signUpInNewWorkspace(input: { displayName: \"$name\" }) { loginToken { token } workspace { workspaceUrls { subdomainUrl } } } }" '{}'
    login_token="$(jq -r '.data.signUpInNewWorkspace.loginToken.token' <<<"$response")"
    origin="$(jq -r '.data.signUpInNewWorkspace.workspace.workspaceUrls.subdomainUrl' <<<"$response")"
    log twenty "workspace for $slug created"
  else
    login_token="$(jq -r '.loginToken' <<<"$workspace")"
    origin="$(jq -r '.workspaceUrls.subdomainUrl' <<<"$workspace")"
  fi
  twenty_graphql "" "mutation(\$t: String!, \$o: String!) { getAuthTokensFromLoginToken(loginToken: \$t, origin: \$o) { tokens { accessOrWorkspaceAgnosticToken { token } } } }" \
    "$(jq -nc --arg t "$login_token" --arg o "${origin%/}" '{t: $t, o: $o}')"
  token="$(jq -r '.data.getAuthTokensFromLoginToken.tokens.accessOrWorkspaceAgnosticToken.token' <<<"$response")"
  call POST "$twenty_url/metadata" -H "Authorization: Bearer $token" "${json[@]}" \
    -d "$(jq -nc --arg q "mutation { activateWorkspace(data: { displayName: \"$name\" }) { id } }" '{query: $q}')"
  twenty_graphql "$token" '{ getRoles { id label } }' '{}'
  role_id="$(jq -r '.data.getRoles[] | select(.label == "Admin") | .id' <<<"$response")"
  expires="2126-01-01T00:00:00.000Z"
  [[ "$role_id" =~ ^[0-9a-f-]{36}$ ]] || die twenty "no Admin role in the $slug workspace"
  twenty_graphql "$token" "mutation { createApiKey(input: { name: \"citeladder\", expiresAt: \"$expires\", roleId: \"$role_id\" }) { id } }" '{}'
  key_id="$(jq -r '.data.createApiKey.id' <<<"$response")"
  [[ "$key_id" =~ ^[0-9a-f-]{36}$ ]] || die twenty "API key was not created for $slug"
  twenty_graphql "$token" "mutation { generateApiKeyToken(apiKeyId: \"$key_id\", expiresAt: \"$expires\") { token } }" '{}'
  store "$key_name" "$(jq -r '.data.generateApiKeyToken.token' <<<"$response")"
  log twenty "API key for $slug created"
}

chatwoot_admin() {
  local output token user_id body
  output="$(bash "${ENGINE_EXEC_SCRIPT:-$root/deploy/stack.sh}" exec -e "ADMIN_EMAIL=$admin_email" chatwoot bundle exec rails runner \
    'print "PLATFORM_TOKEN=", PlatformApp.find_or_create_by!(name: "citeladder").access_token.token, "\n"; user = User.find_by(email: ENV.fetch("ADMIN_EMAIL")); print "USER_ID=", user.id, "\n" if user' 2>/dev/null)"
  token="$(sed -n 's/^PLATFORM_TOKEN=//p' <<<"$output")"
  user_id="$(sed -n 's/^USER_ID=//p' <<<"$output")"
  [[ -n "$token" ]] || die chatwoot "could not read the platform app token"
  store CHATWOOT_PLATFORM_TOKEN "$token"
  if [[ -n "$user_id" ]]; then
    call GET "$chatwoot_url/platform/api/v1/users/$user_id" -H "api_access_token: $token"
    expect chatwoot "read admin user"
    log chatwoot "admin user exists"
  else
    body="$(jq -nc --arg e "$admin_email" --arg p "$admin_password" '{name: "CiteLadder", email: $e, password: $p}')"
    call POST "$chatwoot_url/platform/api/v1/users" -H "api_access_token: $token" "${json[@]}" -d "$body"
    expect chatwoot "create admin user"
    log chatwoot "admin user created"
  fi
  store CHATWOOT_USER_ID "$(jq -r '.id' <<<"$response")"
  store CHATWOOT_API_TOKEN "$(jq -r '.access_token' <<<"$response")"
}

chatwoot_client() {
  local slug="$1" token user_id account_id
  token="$(file_value CHATWOOT_PLATFORM_TOKEN)"
  user_id="$(file_value CHATWOOT_USER_ID)"
  call GET "$chatwoot_url/platform/api/v1/users/$user_id" -H "api_access_token: $token"
  expect chatwoot "read admin user"
  account_id="$(jq -r --arg n "$slug" '[.accounts[] | select(.name == $n) | .id][0] // empty' <<<"$response")"
  if [[ -z "$account_id" ]]; then
    call POST "$chatwoot_url/platform/api/v1/accounts" -H "api_access_token: $token" "${json[@]}" \
      -d "$(jq -nc --arg n "$slug" '{name: $n}')"
    expect chatwoot "create account"
    account_id="$(jq -r '.id' <<<"$response")"
    call POST "$chatwoot_url/platform/api/v1/accounts/$account_id/account_users" -H "api_access_token: $token" \
      "${json[@]}" -d "$(jq -nc --argjson u "$user_id" '{user_id: $u, role: "administrator"}')"
    expect chatwoot "add admin to account"
    log chatwoot "account for $slug created"
  else
    log chatwoot "account for $slug exists"
  fi
  store "CHATWOOT_ACCOUNT_ID_$(suffix "$slug")" "$account_id"
}

postiz_admin() {
  call GET "$postiz_url/api/public/v1/is-connected" -H "Authorization: none"
  [[ "$status" =~ ^[24] ]] || die postiz "API returned HTTP $status"
  log postiz "API reachable; one organisation per client is created with --client"
}

postiz_client() {
  local slug="$1" email headers auth body
  email="${admin_email%@*}+$slug@${admin_email#*@}"
  headers="$(mktemp)"
  body="$(jq -nc --arg e "$email" --arg p "$admin_password" '{email: $e, password: $p, provider: "LOCAL"}')"
  call POST "$postiz_url/api/auth/login" -D "$headers" "${json[@]}" -d "$body"
  if ok; then
    log postiz "organisation for $slug exists"
  else
    body="$(jq -nc --arg e "$email" --arg p "$admin_password" --arg c "$slug" '{email: $e, password: $p, company: $c, provider: "LOCAL"}')"
    call POST "$postiz_url/api/auth/register" -D "$headers" "${json[@]}" -d "$body"
    expect postiz "register organisation"
    log postiz "organisation for $slug created"
  fi
  auth="$(sed -n 's/^[Ss]et-[Cc]ookie: auth=\([^;]*\).*/\1/p' "$headers" | tr -d '\r' | head -n 1)"
  rm -f "$headers"
  [[ -n "$auth" ]] || die postiz "no session for $slug"
  call GET "$postiz_url/api/user/self" -H "auth: $auth"
  expect postiz "read organisation"
  store "POSTIZ_API_KEY_$(suffix "$slug")" "$(jq -r '.publicApi' <<<"$response")"
}

metabase_session() {
  local setup_token body
  call GET "$metabase_url/api/session/properties"
  expect metabase "read properties"
  setup_token="$(jq -r '."setup-token" // empty' <<<"$response")"
  if [[ "$(jq -r '."has-user-setup"' <<<"$response")" != true ]]; then
    body="$(jq -nc --arg t "$setup_token" --arg e "$admin_email" --arg p "$admin_password" \
      '{token: $t, user: {email: $e, password: $p, first_name: "CiteLadder", last_name: "Admin", site_name: "CiteLadder"}, prefs: {site_name: "CiteLadder", allow_tracking: false}}')"
    call POST "$metabase_url/api/setup" "${json[@]}" -d "$body"
    expect metabase "setup"
    log metabase "admin user created" >&2
  else
    body="$(jq -nc --arg e "$admin_email" --arg p "$admin_password" '{username: $e, password: $p}')"
    call POST "$metabase_url/api/session" "${json[@]}" -d "$body"
    expect metabase "login"
  fi
  jq -r '.id' <<<"$response"
}

metabase_admin() {
  local session body
  call GET "$metabase_url/api/user/current" -H "x-api-key: $(file_value METABASE_API_KEY)"
  if ! ok; then
    session="$(metabase_session)"
    [[ -n "$session" ]] || die metabase "no session"
    body="$(jq -nc --arg n "citeladder-$(date -u +%Y%m%d%H%M%S)" '{name: $n, group_id: 2}')"
    call POST "$metabase_url/api/api-key" -H "X-Metabase-Session: $session" "${json[@]}" -d "$body"
    expect metabase "create API key"
    store METABASE_API_KEY "$(jq -r '.unmasked_key' <<<"$response")"
    log metabase "API key created"
  else
    log metabase "API key works"
  fi
  metabase_warehouse
}

metabase_warehouse() {
  local body id user
  user="$(setting METABASE_WAREHOUSE_USER "$(setting POSTGRES_USER postgres)")"
  body="$(jq -nc \
    --arg h "$(setting METABASE_WAREHOUSE_HOST postgres)" \
    --arg d "$(setting METABASE_WAREHOUSE_DB "$(setting POSTGRES_DB citeladder)")" \
    --arg u "$user" \
    --arg p "$(setting METABASE_WAREHOUSE_PASSWORD "$(setting POSTGRES_PASSWORD postgres)")" \
    '{engine: "postgres", name: "warehouse", details: {host: $h, port: 5432, dbname: $d, user: $u, password: $p}}')"
  call GET "$metabase_url/api/database" -H "x-api-key: $(file_value METABASE_API_KEY)"
  expect metabase "list databases"
  id="$(jq -r '.data[] | select(.name == "warehouse") | .id' <<<"$response")"
  if [[ -n "$id" ]]; then
    call GET "$metabase_url/api/database/$id" -H "x-api-key: $(file_value METABASE_API_KEY)"
    expect metabase "read warehouse connection"
    if [[ "$(jq -r '.details.user' <<<"$response")" == "$user" ]]; then
      log metabase "warehouse connection exists (user $user)"
      return
    fi
    call PUT "$metabase_url/api/database/$id" -H "x-api-key: $(file_value METABASE_API_KEY)" "${json[@]}" -d "$body"
    expect metabase "update warehouse connection"
    log metabase "warehouse connection now reads as $user"
    return
  fi
  call POST "$metabase_url/api/database" -H "x-api-key: $(file_value METABASE_API_KEY)" "${json[@]}" -d "$body"
  expect metabase "add warehouse connection"
  log metabase "warehouse connection added"
}

metabase_client() {
  local slug="$1" name="client:$1"
  call GET "$metabase_url/api/collection" -H "x-api-key: $(file_value METABASE_API_KEY)"
  expect metabase "list collections"
  if [[ -n "$(jq -r --arg n "$name" '.[] | select(.name == $n) | .id' <<<"$response")" ]]; then
    log metabase "collection for $slug exists"
    return
  fi
  call POST "$metabase_url/api/collection" -H "x-api-key: $(file_value METABASE_API_KEY)" "${json[@]}" \
    -d "$(jq -nc --arg n "$name" '{name: $n}')"
  expect metabase "create collection"
  log metabase "collection for $slug created"
}

for engine in "${engines[@]}"; do
  "${engine}_admin"
  for slug in "${clients[@]}"; do "${engine}_client" "$slug"; done
done
