#!/bin/bash
# Setup script for the Claude Code cloud environment (paste into the environment's Setup script).
# Runs as root on Ubuntu 24.04 before Claude starts. Keep it under ~5 minutes so it is cached.
set -euo pipefail

# Node 22 + pnpm via corepack
if ! node -v 2>/dev/null | grep -q '^v22'; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi
corepack enable
corepack prepare pnpm@latest --activate

# Tools used by gates
apt-get update
apt-get install -y shellcheck jq postgresql-client

# Playwright browser (Chromium only) for e2e
npx --yes playwright@latest install --with-deps chromium

# Pre-pull dev images once the compose file exists (cached by the environment)
if [ -f deploy/compose.dev.yaml ]; then
  docker compose -f deploy/compose.dev.yaml --profile core pull || true
fi
