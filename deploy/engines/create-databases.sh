#!/usr/bin/env bash
set -euo pipefail

read -r -a databases <<<"${ENGINE_DATABASES:?list the engine databases}"

for name in "${databases[@]}"; do
  [[ "$name" =~ ^[a-z][a-z0-9_]*$ ]] || { printf 'invalid database name: %s\n' "$name" >&2; exit 1; }
  if [[ "$(psql -tAc "SELECT 1 FROM pg_database WHERE datname = '$name'")" == "1" ]]; then
    printf 'database %s exists\n' "$name"
  else
    psql -v ON_ERROR_STOP=1 -c "CREATE DATABASE \"$name\""
    printf 'database %s created\n' "$name"
  fi
done
