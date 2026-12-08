#!/usr/bin/env bash
# The app's side of the screenshots #731 matches it against the design by: the board as the design
# shows it, after a delete and with the add form open, light and dark. run-on-emulator.sh runs it
# last in the board share, as it clears gunnar's board. The four screenshots go to
# maestro-output/look/, in the share's artifact.
set -euo pipefail

here="$(dirname "$0")"
mkdir -p maestro-output/look

# Whatever happened, the screenshots taken so far are gathered, and the emulator is as it was.
finish() {
  find maestro-output -path '*/takeScreenshot/look-*.png' -exec cp {} maestro-output/look/ \;
  adb shell cmd uimode night no || true
  adb shell wm size reset || true
  adb shell wm density reset || true
}
trap finish EXIT

# 390 dp wide, as the design's phone; as tall as its artboard, 940 dp, plus Android's status bar
# (24 dp) and three-button navigation bar (48 dp). At 3 pixels a dp.
adb shell wm density 480
adb shell wm size 1170x3036

for theme in light dark; do
  adb shell cmd uimode night "$([[ $theme == dark ]] && echo yes || echo no)"
  bash "$here/seed.sh"
  maestro test -e THEME="$theme" "$here/board.yaml" --test-output-dir maestro-output \
    --format junit --output "maestro-output/look-$theme.xml" 2>&1 |
    tee "maestro-output/look-$theme-console.txt"
done
