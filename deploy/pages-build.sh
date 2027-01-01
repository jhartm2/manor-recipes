#!/usr/bin/env bash
# Cloudflare Pages build for a content repository that has this code as a submodule in app/.
# Pages build command: bash app/deploy/pages-build.sh     Output directory: dist
set -euo pipefail
cd "$(dirname "$0")/../.."          # the content repository
git submodule update --init --depth 1 app 2>/dev/null || true
# Pages Functions are picked up from the top of the project after the build, so put them there.
rm -rf functions lib
cp -r app/functions app/lib .
PY=$(command -v python3 || command -v python)
"$PY" -m pip install -r app/requirements.txt
"$PY" app/build.py . --out dist
