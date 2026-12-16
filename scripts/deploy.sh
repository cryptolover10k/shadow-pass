#!/usr/bin/env bash
# Build + deploy ShadowPass pool to Stellar testnet.
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH="$HOME/.local/bin:$HOME/.cargo/bin:$PATH"
stellar contract build --package shadowpass-pool
node scripts/deploy.mjs "$@"
