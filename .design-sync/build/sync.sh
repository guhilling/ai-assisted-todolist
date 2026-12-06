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
# What was built: the branch and commit, and -dirty when the sources had uncommitted changes.
ref="$(git branch --show-current || true)"
ref="${ref:-HEAD}@$(git rev-parse --short HEAD)"
if [ -n "$(git status --porcelain -- "$repo/frontend" "$repo/.design-sync")" ]; then
  ref="$ref-dirty"
fi
python3 "$here/generate.py" "$repo" "$out" "$ref" \
  "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
# The types the design agent reads must compile: index.d.ts and each card's own file.
(cd "$repo/frontend" && npx tsc --ignoreConfig --noEmit --strict --typeRoots node_modules/@types \
  --types react "$out/project/components/index.d.ts" "$out"/project/components/*/*.d.ts)
# Playwright and its Chromium come from the end-to-end tests' install (`npm ci` in e2e/), or from
# another checkout's through PLAYWRIGHT; nothing is installed here.
node "$here/render-check.cjs" "${PLAYWRIGHT:-$repo/e2e/node_modules/playwright}" \
  "$out/project" "$out/shots"
