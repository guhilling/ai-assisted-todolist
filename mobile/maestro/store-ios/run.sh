#!/usr/bin/env bash
# The steps around it are in prepare.sh.
# Throwaway (#608): the App Store's screenshots on one simulator, in one language: $1 udid, $2 en|de, $3 prefix.
set -uo pipefail
dev="$1"; lang="$2"; prefix="$3"
here="$(cd "$(dirname "$0")" && pwd)"
export MAESTRO_CLI_NO_ANALYTICS=1
m() { ~/.maestro/bin/maestro --device "$dev" test "${env[@]}" "$@" --test-output-dir "$here/out" 2>&1 | grep -E 'FAILED' | head -3; }
flowtext() { local f; f=$(mktemp -t flow).yaml; cat > "$f"; m "$f"; }
where() { ~/.maestro/bin/maestro --device "$dev" hierarchy 2>/dev/null | python3 "$here/bounds.py" "$1"; }
bar() { local time=(--time 2026-12-20T09:00:00.000Z); [[ $prefix == ipad ]] && time=(); xcrun simctl status_bar "$dev" clear; xcrun simctl status_bar "$dev" override ${time[@]+"${time[@]}"} --dataNetwork wifi --wifiMode active --wifiBars 3 --cellularMode notSupported --batteryState discharging --batteryLevel 100 --operatorName "" ; }
shot() { sleep "${2:-3}"; xcrun simctl io "$dev" screenshot "$here/$prefix-$lang-$1.png" > /dev/null 2>&1; echo "took $prefix-$lang-$1"; }

if [[ $lang == de ]]; then
  env=(-e "CAKE=.*Torte bestellen.*" -e "CAKE_EDIT=„Torte bestellen“ bearbeiten" -e "GOT_IT=Verstanden" -e "TURN_ON=Einschalten"
    -e "LAST=.*Zug nach Wien buchen.*" -e "CANCEL=Abbrechen" -e "ADD_TASK=Aufgabe hinzufügen" -e "CALL=Anruf mit Tokio"
    -e "ADD_TIME=Uhrzeit wählen" -e "ZONE_NOW=Berlin \\(Europe\\)" -e "ALLOW=(Erlauben|Allow)")
  photo="Foto, 20\\. Dezember.*"; hour="09 .*"
else
  env=(-e "CAKE=.*Order the birthday cake.*" -e "CAKE_EDIT=Edit “Order the birthday cake”" -e "GOT_IT=Got it" -e "TURN_ON=Turn on"
    -e "LAST=.*Book the train to Vienna.*" -e "CANCEL=Cancel" -e "ADD_TASK=Add a task" -e "CALL=Call the Tokyo office"
    -e "ADD_TIME=Add a time" -e "ZONE_NOW=Berlin \\(Europe\\)" -e "ALLOW=(Allow|Erlauben)")
  photo="Photo, 20\\. December.*"; hour="09 .*"
fi
xcrun simctl ui "$dev" appearance light
bar
bash "$here/seed.sh" "$lang" > /dev/null

# 1: the board.
m "$here/board.yaml"
shot 1-board 8
# 3: the cake's task, with its two files.
m "$here/files.yaml"
shot 3-files 4
m "$here/cancel.yaml"
# 4: a task at 09:00 in Tokyo, not added. The wheel is turned and back, which sets the time.
m "$here/zone1.yaml"
read -r x y w h < <(where "$hour")
step=$(( h / 9 ))
flowtext <<FLOW
appId: de.hilling.taskfest.dev
---
- swipe: {start: "$x, $((y + step))", end: "$x, $y", duration: 600}
- waitForAnimationToEnd
- swipe: {start: "$x, $y", end: "$x, $((y + step))", duration: 600}
- waitForAnimationToEnd
- extendedWaitUntil: {visible: {id: "zone-switch"}, timeout: 5000}
FLOW
m "$here/zone2.yaml"
if [[ $prefix != ipad ]]; then
flowtext <<FLOW
appId: de.hilling.taskfest.dev
---
- swipe: {start: "90%, 55%", end: "90%, 85%", duration: 500}
- waitForAnimationToEnd
FLOW
fi
shot 4-time-zone 2
m "$here/cancel.yaml"
# 5: the share sheet over Photos, TaskFest among its apps, for the cake's picture.
m -e "PHOTO=$photo" "$here/share-photo.yaml"
shot 5-share 3
xcrun simctl terminate "$dev" com.apple.mobileslideshow
# 6: the board, dark.
xcrun simctl ui "$dev" appearance dark
bar
m "$here/board.yaml"
shot 6-dark 8
xcrun simctl ui "$dev" appearance light
