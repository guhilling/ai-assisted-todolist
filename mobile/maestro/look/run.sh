#!/usr/bin/env bash
# The app's side of the screenshots #731 matches it against the design by: the board as the design
# shows it, after a delete and with the add form open, light and dark. run-on-emulator.sh runs it
# last in the board share, as it clears gunnar's board. The screenshots go to
# maestro-output/look/, in the share's artifact.
set -euo pipefail

here="$(dirname "$0")"
mkdir -p maestro-output/look

# adb now and then answers "device offline" for a moment (emulator-ready.sh): each call is tried
# three times.
retry() {
  for _ in 1 2 3; do
    "$@" && return 0
    sleep 2
  done
  return 1
}

# Older than every screenshot an attempt takes; see below.
mark=$(mktemp)
# Whatever happened, the emulator is put back as it was.
# shellcheck disable=SC2329  # run by the trap below
finish() {
  retry adb shell cmd uimode night no || true
  retry adb shell wm size reset || true
  retry adb shell wm density reset || true
  rm -f "$mark"
}
trap finish EXIT

# 390 dp wide, as the design's phone, at 3 pixels a dp. Asked for more height, the emulator kept
# 1920 pixels, 640 dp: board.yaml scrolls to the rest of the board.
retry adb shell wm density 480
retry adb shell wm size 1170x1920

# Each theme on its own, tried twice, switching the emulator to it included: one that fails
# leaves the other its screenshots. After each attempt, the screenshots it took are copied into
# look/, so those of the last attempt are the ones there.
failed=0
for theme in light dark; do
  for attempt in 1 2; do
    touch "$mark"
    passed=0
    if retry adb shell cmd uimode night "$([[ $theme == dark ]] && echo yes || echo no)" &&
      bash "$here/seed.sh" &&
      maestro test -e THEME="$theme" "$here/board.yaml" --test-output-dir maestro-output \
        --format junit --output "maestro-output/look-$theme-$attempt.xml" 2>&1 |
      tee "maestro-output/look-$theme-$attempt-console.txt"; then
      passed=1
    fi
    find maestro-output -newer "$mark" -path '*/takeScreenshot/look-*.png' \
      -exec cp {} maestro-output/look/ \; || true
    if (( passed )); then continue 2; fi
  done
  failed=1
done
exit $failed
