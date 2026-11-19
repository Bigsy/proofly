#!/usr/bin/env bash
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
source_dir="$root/node_modules/harper.js"
vendor_dir="$root/vendor/harper"
mode="${1:-copy}"

files=(
  "dist/index.js"
  "dist/BinaryModule-DMhzYB6c.js"
  "dist/binary.js"
  "dist/harper_wasm_bg.wasm"
  "LICENSE"
)
hashes=(
  "c7fb5d3cab31ef4a1443ff6867acc69a2ac3b56d02e6f017051a4ce1cd9149c5"
  "77a73fbcc2cad3b04535a12cd03675c3be8ba20b896aba3821d99d4307f416b3"
  "d6676069bab471c28f3adabda084b3e4326cebe42a4ebd8e474a20a1491dc8bc"
  "59594a825a04c152a5e0a47ccbd3d2c89efc98469658de0f0d2a1df27093ba00"
  "fbc8f1bffe04ab962340fabb1324d57d8b875070f67759d606516144ee53ac19"
)

if [[ "$mode" != "copy" && "$mode" != "--check" ]]; then
  echo "usage: tools/vendor-harper.sh [--check]" >&2
  exit 2
fi

actual_version="$(node -p "require('$source_dir/package.json').version" 2>/dev/null || true)"
if [[ "$actual_version" != "3.2.0" ]]; then
  echo "harper.js 3.2.0 must be installed (found: ${actual_version:-missing})" >&2
  exit 1
fi

for i in "${!files[@]}"; do
  source="$source_dir/${files[$i]}"
  [[ -f "$source" ]] || { echo "missing Harper source asset: ${files[$i]}" >&2; exit 1; }
  actual="$(shasum -a 256 "$source" | awk '{print $1}')"
  [[ "$actual" == "${hashes[$i]}" ]] || {
    echo "unexpected hash for Harper ${files[$i]}: $actual" >&2
    exit 1
  }
done

if [[ "$mode" == "copy" ]]; then
  mkdir -p "$vendor_dir"
  for file in "${files[@]}"; do
    cp "$source_dir/$file" "$vendor_dir/$(basename "$file")"
  done
fi

for i in "${!files[@]}"; do
  vendored="$vendor_dir/$(basename "${files[$i]}")"
  [[ -f "$vendored" ]] || { echo "missing vendored Harper asset: $vendored" >&2; exit 1; }
  actual="$(shasum -a 256 "$vendored" | awk '{print $1}')"
  [[ "$actual" == "${hashes[$i]}" ]] || {
    echo "stale vendored Harper asset: $vendored" >&2
    exit 1
  }
done

mapfile_command="$(command -v mapfile || true)"
if [[ -n "$mapfile_command" ]]; then
  mapfile -t extras < <(find "$vendor_dir" -maxdepth 1 -type f -print | sort)
else
  extras=()
  while IFS= read -r file; do extras+=("$file"); done < <(find "$vendor_dir" -maxdepth 1 -type f -print | sort)
fi
if [[ "${#extras[@]}" -ne "${#files[@]}" ]]; then
  echo "vendor/harper contains unexpected files; rerun npm run vendor:harper" >&2
  exit 1
fi

echo "Harper 3.2.0 vendor assets verified"
