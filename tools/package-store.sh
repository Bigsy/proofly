#!/usr/bin/env bash
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$root"

if [[ $# -gt 1 || ( $# -eq 1 && "$1" != "--dev" ) ]]; then
  echo "Usage: tools/package-store.sh [--dev]" >&2
  exit 2
fi

# The release workflow captures stdout as the path. Both modes use the same
# vendor check and explicit list of files to ship.
bash tools/vendor-harper.sh --check >&2

exec node tools/package-extension.mjs "${1:---store}" \
  manifest.json \
  background.js \
  offscreen.html \
  offscreen.js \
  sidepanel.html \
  sidepanel.css \
  sidepanel.js \
  rewrite.js \
  LICENSE \
  THIRD_PARTY_NOTICES.md \
  PRIVACY.md \
  icons \
  lib \
  ui \
  page \
  popup \
  vendor \
  options
