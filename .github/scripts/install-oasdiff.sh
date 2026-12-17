#!/usr/bin/env bash
# Installs oasdiff for the step after it: contract-ci.yml, which checks the API breaks nothing the
# oldest supported release relies on, and cut-release.yml, which decides the next release's
# version with it. One pin for both, so the release weighs a change as the gate did (#297, #559);
# test_release_version.py holds both to it, and Renovate moves it.
#
# From oasdiff's GitHub release, a static binary, rather than its image, which is on docker.io
# only, whose pull limit fails a run (#770). The archive is checked against the checksums.txt the
# same release publishes, which needs no hash pinned here for Renovate to move: it catches a
# damaged or swapped download, though not a release replaced as a whole.
set -euo pipefail

OASDIFF_VERSION=1.33.0

release="https://github.com/oasdiff/oasdiff/releases/download/v${OASDIFF_VERSION}"
archive="oasdiff_${OASDIFF_VERSION}_linux_amd64.tar.gz"
dir="${RUNNER_TEMP:?}/oasdiff"
mkdir -p "$dir"
cd "$dir"
curl --fail --silent --show-error --location --retry 3 \
  --remote-name "$release/$archive" --remote-name "$release/checksums.txt"
grep " ${archive}\$" checksums.txt | sha256sum --check --strict -
tar -xzf "$archive" oasdiff
echo "$dir" >> "${GITHUB_PATH:?}"
"$dir/oasdiff" --version
