#!/usr/bin/env bash
# Seed the pool anonymity set (many deposits from many friendbot accounts).
set -euo pipefail
cd "$(dirname "$0")/.."
node scripts/seed.mjs "$@"
