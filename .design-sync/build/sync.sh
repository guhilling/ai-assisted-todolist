#!/usr/bin/env bash
# Builds the Design System artifact's files into ds-bundle/project/ from this checkout, then
# renders every card in both themes into ds-bundle/shots/. Publishing them is a Claude session's
# job, with its Artifact tool: .design-sync/NOTES.md says which files and in what order.
set -euo pipefail

repo=$(git rev-parse --show-toplevel)
here="$repo/.design-sync/build"
out="$repo/ds-bundle"

(cd "$repo/frontend" && npm run build:ds)
rm -rf "$out"
node "$here/build.mjs" "$repo/frontend" "$repo/.design-sync/previews" \
  "$repo/.design-sync/components.json" "$out"
python3 "$here/generate.py" "$repo" "$out" "$(git rev-parse --short HEAD)" \
  "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
# Playwright and its Chromium come from the end-to-end tests' install (`npm ci` in e2e/), or from
# another checkout's through PLAYWRIGHT; nothing is installed here.
node "$here/render-check.cjs" "${PLAYWRIGHT:-$repo/e2e/node_modules/playwright}" \
  "$out/project" "$out/shots"
