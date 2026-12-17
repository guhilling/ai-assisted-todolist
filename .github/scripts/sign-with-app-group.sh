#!/usr/bin/env bash
# Signs a built iOS app ad hoc -- with no certificate -- carrying the share extension's App Group
# (#356). The release archives unsigned, and the export signs with the entitlements it finds in the
# archive's signatures: unsigned, there are none, and the App Group the extension hands shares to
# the app through would be lost. Signed here first, the export keeps it.
#
#   sign-with-app-group.sh <App.app> <the app's entitlements> <the extension's entitlements>
#
# Each with its own entitlements, exactly as the project generates them: push's aps-environment
# included, "production" on qa and prod, whose App IDs have push (#277), and absent from the dev
# build, which has none (app.config.ts). Anything a plugin adds stays, and the export fails if the
# App ID does not allow it, rather than leaving it out unnoticed. Nested code first, since a
# signature covers what is inside. mobile-ci.yml runs this on its simulator build of dev, so a
# release finds the App Group's signing working; the push entitlement, which dev does not have, is
# first signed by a release build of qa or prod, as Firebase's file is first built into one on
# Android (doc/mobile/push.md).
set -euo pipefail

app="$1"
app_entitlements="$2"
extension_entitlements="$3"

if [[ -d "$app/Frameworks" ]]; then
  find "$app/Frameworks" -maxdepth 1 \( -name '*.framework' -o -name '*.dylib' \) -exec codesign --force --sign - {} \;
fi
for extension in "$app"/PlugIns/*.appex; do
  codesign --force --sign - --entitlements "$extension_entitlements" "$extension"
done
codesign --force --sign - --entitlements "$app_entitlements" "$app"
codesign --verify --deep --strict "$app"
