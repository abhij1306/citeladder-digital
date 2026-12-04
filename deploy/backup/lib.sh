#!/usr/bin/env bash

count_sql() {
  cat <<'SQL'
select n.nspname || '.' || c.relname,
  (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from %I.%I', n.nspname, c.relname), false, true, '')))[1]::text
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where c.relkind = 'r' and n.nspname not in ('pg_catalog', 'information_schema') and n.nspname not like 'pg\_toast%'
order by 1
SQL
}

skipped_volume() {
  case "$1" in
    postgres-data | temporal-elasticsearch-data | caddy-config) return 0 ;;
    *) return 1 ;;
  esac
}

backup_version() {
  local dir="$1" root="$2" name="$3" value
  value="$(env_get "$dir/versions.env" "$name")"
  if [[ -z "$value" ]]; then value="$(env_get "$root/deploy/versions.env" "$name")"; fi
  [[ -n "$value" ]] || die "$name is not pinned in versions.env"
  printf '%s' "$value"
}

backup_setting() {
  local env_file="$1" name="$2" value="${!2:-}"
  if [[ -z "$value" ]]; then value="$(env_get "$env_file" "$name")"; fi
  printf '%s' "$value"
}

backup_target() {
  local env_file="$1" dir="$2" bucket prefix local_dir
  bucket="$(backup_setting "$env_file" BACKUP_S3_BUCKET)"
  prefix="$(backup_setting "$env_file" BACKUP_S3_PREFIX)"
  prefix="${prefix:-citeladder}"
  if [[ -n "$bucket" ]]; then
    printf 'bk:%s/%s' "$bucket" "$prefix"
  else
    local_dir="$(backup_setting "$env_file" BACKUP_LOCAL_DIR)"
    printf '%s' "${local_dir:-$dir/backups/nightly}"
  fi
}

rclone_run() {
  local env_file="$1" image="$2" target="$3"
  shift 3
  local args=(--rm --network host -v "$BACKUP_WORK_ROOT:$BACKUP_WORK_ROOT")
  if [[ "$target" == bk:* ]]; then
    RCLONE_CONFIG_BK_ENDPOINT="$(backup_setting "$env_file" BACKUP_S3_ENDPOINT)"
    RCLONE_CONFIG_BK_ACCESS_KEY_ID="$(backup_setting "$env_file" BACKUP_S3_ACCESS_KEY_ID)"
    RCLONE_CONFIG_BK_SECRET_ACCESS_KEY="$(backup_setting "$env_file" BACKUP_S3_SECRET_ACCESS_KEY)"
    RCLONE_CONFIG_BK_REGION="$(backup_setting "$env_file" BACKUP_S3_REGION)"
    RCLONE_CONFIG_BK_REGION="${RCLONE_CONFIG_BK_REGION:-us-east-1}"
    export RCLONE_CONFIG_BK_ENDPOINT RCLONE_CONFIG_BK_ACCESS_KEY_ID RCLONE_CONFIG_BK_SECRET_ACCESS_KEY RCLONE_CONFIG_BK_REGION
    args+=(-e RCLONE_CONFIG_BK_TYPE=s3 -e RCLONE_CONFIG_BK_PROVIDER=Other -e RCLONE_S3_NO_CHECK_BUCKET=true
      -e RCLONE_CONFIG_BK_ENDPOINT -e RCLONE_CONFIG_BK_ACCESS_KEY_ID -e RCLONE_CONFIG_BK_SECRET_ACCESS_KEY
      -e RCLONE_CONFIG_BK_REGION)
  else
    [[ "$BACKUP_WORK_ROOT/" != "$target/"* ]] || die "BACKUP_LOCAL_DIR must not be $BACKUP_WORK_ROOT or one of its parents"
    mkdir -p "$target"
    chmod 700 "$target"
    args+=(-v "$target:$target")
  fi
  docker run "${args[@]}" "$image" --config "" "$@"
}

table_counts() {
  local runner="$1" db databases
  mapfile -t databases < <("$runner" -d postgres -At -c "select datname from pg_database where datallowconn and not datistemplate order by 1" </dev/null)
  [[ ${#databases[@]} -gt 0 ]] || die "no databases found"
  for db in "${databases[@]}"; do
    "$runner" -d "$db" -At -F $'\t' -c "$(count_sql)" </dev/null |
      awk -v db="$db" -F '\t' '{ print db "\t" $1 "\t" $2 }'
  done | LC_ALL=C sort
}
