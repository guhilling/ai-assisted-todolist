#!/usr/bin/env bash
# Installs oasdiff for the step after it: Contract CI, which checks the API breaks nothing the
# oldest supported release relies on, and cut-release.yml, which decides the next release's
# version with it. One pin for both, so the release weighs a change as the gate did (#297, #559);
# test_release_version.py holds both to it, and Renovate moves it.
#
# From oasdiff's GitHub release, a static binary, rather than its image, which is on docker.io
# only, whose pull limit fails a run (#770). Without a checksum, as SeaweedFS's release (#766): it
# trusts GitHub's release over HTTPS, so that Renovate's updates of the pin stay automerged.
set -euo pipefail

OASDIFF_VERSION=1.33.0

dir="${RUNNER_TEMP:?}/oasdiff"
mkdir -p "$dir"
curl --fail --silent --show-error --location --retry 3 \
  "https://github.com/oasdiff/oasdiff/releases/download/v${OASDIFF_VERSION}/oasdiff_${OASDIFF_VERSION}_linux_amd64.tar.gz" |
  tar -xz -C "$dir" oasdiff
echo "$dir" >> "${GITHUB_PATH:?}"
"$dir/oasdiff" --version
