#!/usr/bin/env bash
set -euo pipefail

read -r -a databases <<<"${ENGINE_DATABASES:?list the engine databases}"

exists() {
  local name="$1"
  [[ "$(psql -tAc "SELECT 1 FROM pg_database WHERE datname = '$name'")" == "1" ]]
}

for name in "${databases[@]}"; do
  [[ "$name" =~ ^[a-z][a-z0-9_]*$ ]] || { printf 'invalid database name: %s\n' "$name" >&2; exit 1; }
  if exists "$name"; then
    printf 'database %s exists\n' "$name"
  elif psql -v ON_ERROR_STOP=1 -c "CREATE DATABASE \"$name\"" || exists "$name"; then
    printf 'database %s created\n' "$name"
  else
    printf 'could not create database %s\n' "$name" >&2
    exit 1
  fi
done
