#!/usr/bin/env bash
set -euo pipefail

read -r -a databases <<<"${ENGINE_DATABASES:?list the engine databases}"

exists() {
  local name="$1"
  [[ "$(psql -tAc "SELECT 1 FROM pg_database WHERE datname = '$name'")" == "1" ]]
}

create_database() {
  local name="$1"
  if exists "$name"; then
    printf 'database %s exists\n' "$name"
  elif psql -v ON_ERROR_STOP=1 -c "CREATE DATABASE \"$name\"" || exists "$name"; then
    printf 'database %s created\n' "$name"
  else
    printf 'could not create database %s\n' "$name" >&2
    exit 1
  fi
}

extensions_for() {
  case "$1" in
    chatwoot) printf '%s\n' pg_stat_statements pg_trgm pgcrypto vector ;;
    *) ;;
  esac
}

ensure_role() {
  local name="$1" password="$2"
  ENGINE_ROLE_PASSWORD="$password" psql -v ON_ERROR_STOP=1 -q -v role="$name" <<'SQL'
\getenv password ENGINE_ROLE_PASSWORD
SELECT format('CREATE ROLE %I LOGIN', :'role') WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = :'role') \gexec
ALTER ROLE :"role" WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD :'password';
ALTER DATABASE :"role" OWNER TO :"role";
REVOKE ALL ON DATABASE :"role" FROM PUBLIC;
GRANT CONNECT, TEMPORARY ON DATABASE :"role" TO :"role";
SQL
}

hand_over_objects() {
  local name="$1" extension
  while read -r extension; do
    [[ -n "$extension" ]] || continue
    psql -v ON_ERROR_STOP=1 -q -d "$name" -c "CREATE EXTENSION IF NOT EXISTS \"$extension\""
  done < <(extensions_for "$name")
  psql -v ON_ERROR_STOP=1 -q -d "$name" -v role="$name" <<'SQL'
SELECT set_config('citeladder.engine_role', :'role', false) AS engine_role \gset
DO $$
DECLARE
  owner text := current_setting('citeladder.engine_role');
  item record;
BEGIN
  FOR item IN
    SELECT n.nspname FROM pg_namespace n
    WHERE n.nspowner = 'postgres'::regrole AND n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'
      AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_namespace'::regclass AND d.objid = n.oid AND d.deptype = 'e')
  LOOP
    EXECUTE format('ALTER SCHEMA %I OWNER TO %I', item.nspname, owner);
  END LOOP;
  FOR item IN
    SELECT c.oid::regclass AS relation,
      CASE c.relkind WHEN 'v' THEN 'VIEW' WHEN 'm' THEN 'MATERIALIZED VIEW' WHEN 'S' THEN 'SEQUENCE'
        WHEN 'f' THEN 'FOREIGN TABLE' ELSE 'TABLE' END AS kind
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE c.relowner = 'postgres'::regrole AND c.relkind IN ('r', 'p', 'v', 'm', 'S', 'f')
      AND n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'
      AND NOT EXISTS (
        SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid
          AND (d.deptype = 'e' OR (c.relkind = 'S' AND d.deptype IN ('a', 'i'))))
  LOOP
    EXECUTE format('ALTER %s %s OWNER TO %I', item.kind, item.relation, owner);
  END LOOP;
  FOR item IN
    SELECT p.oid::regprocedure AS routine FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE p.proowner = 'postgres'::regrole AND n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'
      AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e')
  LOOP
    EXECUTE format('ALTER ROUTINE %s OWNER TO %I', item.routine, owner);
  END LOOP;
  FOR item IN
    SELECT t.oid::regtype AS type_name FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
    WHERE t.typowner = 'postgres'::regrole AND t.typtype IN ('e', 'd', 'c', 'r')
      AND (t.typtype <> 'c' OR (SELECT c.relkind FROM pg_class c WHERE c.oid = t.typrelid) = 'c')
      AND n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'
      AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_type'::regclass AND d.objid = t.oid AND d.deptype = 'e')
  LOOP
    EXECUTE format('ALTER TYPE %s OWNER TO %I', item.type_name, owner);
  END LOOP;
END
$$;
SQL
}

for name in "${databases[@]}"; do
  [[ "$name" =~ ^[a-z][a-z0-9_]*$ ]] || { printf 'invalid database name: %s\n' "$name" >&2; exit 1; }
  create_database "$name"
  password_var="ENGINE_DB_PASSWORD_${name^^}"
  password="${!password_var:-}"
  if [[ -z "$password" ]]; then
    printf 'database %s stays with the postgres role (%s is not set)\n' "$name" "$password_var"
    continue
  fi
  ensure_role "$name" "$password"
  hand_over_objects "$name"
  printf 'database %s is owned by role %s\n' "$name" "$name"
done
