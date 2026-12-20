#!/usr/bin/env bash
# Throwaway (#608): what the App Store's screenshots were taken with, on a Mac, on 2026-12-20.
# Not run by CI: GitHub's macOS runners have no container runtime for the end-to-end stack.
#
#  1. The stack, in Podman, with Docker Compose as its provider (brew install docker-compose):
#       podman compose -f deployment/docker/docker-compose.e2e.serverless.yml up -d --wait
#  2. The dev app, built for the simulator as CI's iOS job builds it (APP_VARIANT=dev, npm ci,
#     npx expo prebuild --platform ios, xcodebuild ... -sdk iphonesimulator), then this script on
#     the built .app ($1): named as in production, allowed plain HTTP to s3.localhost -- the stack's
#     file links, which App Transport Security refuses, NSAllowsLocalNetworking covering neither
#     .localhost's subdomains nor any other name both the simulator and the containers resolve --
#     and signed with the App Group, as CI signs it.
#  3. Simulators: an iPhone 17 Pro Max (1320 x 2868) and a 13-inch iPad Pro (M5) (2064 x 2752),
#     iOS 27.2, the iPad set to Full-Screen Apps (Settings → Multitasking & Gestures), so no window
#     grip shows; the cake's picture added to Photos (xcrun simctl addmedia <udid> cake.png); signed
#     in once (sign-in.yaml); the language set per run:
#       xcrun simctl spawn <udid> defaults write -g AppleLanguages -array de-DE   # then reboot it
#  4. run.sh <udid> en|de iphone|ipad, and reminder.sh for the lock screen; flatten.swift on every
#     PNG, since Apple takes none with an alpha channel; the reminders as JPEG, their wallpaper's
#     gradients being 5 MB as PNG.
set -euo pipefail
app="$1"
pb=/usr/libexec/PlistBuddy
$pb -c 'Set :CFBundleDisplayName TaskFest' "$app/Info.plist"
$pb -c 'Set :CFBundleDisplayName "Create Task"' "$app/PlugIns/expo-sharing-extension.appex/Info.plist"
$pb -c 'Add :NSAppTransportSecurity:NSExceptionDomains dict' "$app/Info.plist"
$pb -c 'Add :NSAppTransportSecurity:NSExceptionDomains:localhost dict' "$app/Info.plist"
$pb -c 'Add :NSAppTransportSecurity:NSExceptionDomains:localhost:NSIncludesSubdomains bool true' "$app/Info.plist"
$pb -c 'Add :NSAppTransportSecurity:NSExceptionDomains:localhost:NSExceptionAllowsInsecureHTTPLoads bool true' "$app/Info.plist"
bash .github/scripts/sign-with-app-group.sh "$app" \
  "$(ls mobile/ios/*/*.entitlements | grep -v /expo-sharing-extension/)" \
  mobile/ios/expo-sharing-extension/expo-sharing-extension.entitlements
