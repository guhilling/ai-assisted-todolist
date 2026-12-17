#!/usr/bin/env bash
# Shares into the iOS app through the real share sheet (#380): boots an iPhone simulator, installs
# the simulator build mobile-ci.yml's ios job made and signed, and runs the flows in this folder:
# one of the photos every simulator comes with, shared from Photos, and a page shared from Safari.
#
# The simulator stumbles now and then, in a new way each month (#401, #473, #500, #533, #699).
# Rather than a rule for each, a flow that fails runs again, up to three attempts; every attempt
# after a failed one, the next flow's included, runs on a freshly restarted simulator, warmed up
# again. Every retry is a warning, and the step summary lists each flow's attempts and why each
# failed, from Maestro's console and the attempt's JUnit report.
# The one failure never run again is TaskFest crashing, the app or its share extension: macOS writes
# a crash report for a simulator's process as for any other, and one of TaskFest's written during
# the run fails it, even after a flow that passed, and is kept in the artifact.
# Usage: run-on-simulator.sh <path to .app>
set -euo pipefail

app=$1
here=$(cd "$(dirname "$0")" && pwd)
out=${MAESTRO_OUTPUT:-maestro-output-ios}
mkdir -p "$out"
# Where macOS writes its crash reports, a simulator's processes' included: one file each, whose
# first line names the bundle, written within seconds of a crash on a booted simulator.
reports=${CRASH_REPORTS:-$HOME/Library/Logs/DiagnosticReports}
summary=${GITHUB_STEP_SUMMARY:-/dev/null}
# A crash report newer than this was written during the run.
began=$(mktemp)
trap 'rm -f "$began"' EXIT

# The iPhone 18 Pro of the newest iOS runtime that has one, by its version's numbers: as text,
# iOS-26-2 would come after iOS-26-10. That model by name, since the Safari flow taps TaskFest in
# the share sheet by its place on this screen (#658); not the first iPhone, which on Xcode 27's
# image was the iPhone Duo, whose wide screen puts Safari's buttons at the side. Without one, it
# stops and says so.
udid=$(xcrun simctl list devices available -j | python3 -c '
import json, re, sys
devices = json.load(sys.stdin)["devices"]
def version(runtime):
    return tuple(int(n) for n in re.findall(r"\d+", runtime.rsplit("iOS", 1)[-1]))
ios = sorted((r for r in devices if ".iOS-" in r), key=version, reverse=True)
iphone = next((d for r in ios for d in devices[r] if d["name"] == "iPhone 18 Pro"), None)
if iphone is None:
    sys.exit("No iPhone 18 Pro simulator on this runner: the iOS share flows tap by its screen.")
print(iphone["name"], file=sys.stderr)
print(iphone["udid"])')
# Boots it, if need be, and waits until it has.
xcrun simctl bootstatus "$udid" -b
xcrun simctl install "$udid" "$app"
# Photos is logged by its daemons and subsystems as well as its process, whose name matched no line
# of the log (#500); sharinguiservice draws Safari's share sheet.
log_predicate='process CONTAINS[c] "taskfest" OR process CONTAINS[c] "expo-sharing"'
log_predicate+=' OR process == "sharingd" OR process == "sharinguiservice"'
log_predicate+=' OR process CONTAINS[c] "slideshow" OR process == "assetsd"'
log_predicate+=' OR process == "photolibraryd" OR subsystem BEGINSWITH "com.apple.photos"'
log_predicate+=' OR process == "MobileSafari" OR process == "SpringBoard"'
log_predicate+=' OR process == "runningboardd"'
# The notifications' daemon, which the app's start waits on to clear the reminders: when the app
# stayed on its spinner, its requests there apparently never got an answer (#699).
log_predicate+=' OR process == "usernotificationsd"'
# The simulator's log since $1, into $2: the warm-ups', and each share's.
simulator_log() {
  xcrun simctl spawn "$udid" log show --style compact --info --debug \
    --start "$(date -u -r "$1" '+%Y-%m-%d %H:%M:%S')" --predicate "$log_predicate" \
    >"$2" 2>&1 || true
}

# A process's first start on a freshly booted simulator may take over a minute, the app's once did
# (#500): the app is started once until its sign-in shows, and Photos until its grid does, so that
# cost is paid before a share waits for it -- after the first boot, and after every restart. If
# either does not get there, the shares still run. $1 tells each round's output apart.
warm_up() {
  local warm_up
  for warm_up in warm-up-app warm-up-photos; do
    maestro --device "$udid" test "$here/$warm_up.yaml" --test-output-dir "$out" \
      --debug-output "$out/debug-$warm_up-$1" 2>&1 | tee "$out/$warm_up-$1-console.txt" ||
      echo "::warning title=$warm_up did not get there::the shares run anyway (#500)."
  done
}
# An attempt after one that passed runs on the simulator as it is, with TaskFest, Photos and Safari
# closed: each share finds the app closed, as after a restart of the phone, and the extension has to
# open it.
close_apps() {
  for bundle in de.hilling.taskfest.dev com.apple.mobileslideshow com.apple.mobilesafari; do
    xcrun simctl terminate "$udid" "$bundle" 2>/dev/null || true
  done
}
# An attempt after a failed one -- a retry, or the next flow after one that failed -- runs on a
# restarted simulator, warmed up again. A restart ends every app and daemon, Maestro's XCTest runner
# among them, so the attempt inherits nothing the failed one left: a photo Photos never finished
# preparing, a runner that lost the app in front, iOS's question still open, which could otherwise
# be answered by the next share and pass it. A simulator that does not come back is warned of, and
# the attempt runs anyway: it fails if the simulator really is not there, and the run goes on.
restart() {
  xcrun simctl shutdown "$udid" 2>/dev/null || true
  xcrun simctl bootstatus "$udid" -b ||
    echo "::warning title=The simulator did not restart::the attempt runs anyway (#699)."
  warm_up "$1"
}

# Whether TaskFest crashed during the run: a crash report naming its bundle, or its extension's,
# whose id begins with the app's. Each one is copied into the artifact.
taskfest='"bundleID" *: *"de\.hilling\.taskfest'
taskfest_crashed() {
  local report first crashed=1
  while IFS= read -r report; do
    first=
    IFS= read -r first <"$report" || true
    if [[ $first =~ $taskfest ]]; then
      mkdir -p "$out/crash-reports"
      cp "$report" "$out/crash-reports/"
      crashed=0
    fi
  done < <(find "$reports" -maxdepth 1 -name '*.ips' -newer "$began" 2>/dev/null)
  return $crashed
}

# Why Maestro failed an attempt, as its JUnit report says: the first line of the failure, or
# nothing. When Maestro's driver goes away, its console says no more than how long the flow ran.
reported_reason() {
  python3 -c '
import sys, xml.etree.ElementTree as tree
try:
    failure = tree.parse(sys.argv[1]).find(".//failure")
except (OSError, tree.ParseError):
    sys.exit()
if failure is not None and (failure.text or "").strip():
    print(failure.text.strip().splitlines()[0])
' "$1"
}

started=$(date -u +%s)
warm_up boot
simulator_log "$started" "$out/warm-up-simulator.log"

echo "### iOS share" >>"$summary"
status=0
crashed=0
last_failed=0
for flow in share-photo share-link; do
  if (( crashed == 1 )); then
    echo "- $flow: not run, as TaskFest had crashed" >>"$summary"
    continue
  fi
  started=$(date -u +%s)
  result="failed all 3 attempts"
  failures=()
  for attempt in 1 2 3; do
    if (( last_failed == 1 )); then restart "$flow-$attempt"; else close_apps; fi
    # Each attempt keeps its console output, its report and Maestro's debug output -- its
    # screenshots and every command -- in the artifact, so a failed share shows what the simulator
    # did (#401).
    console="$out/$flow-$attempt-console.txt"
    attempt_status=0
    maestro --device "$udid" test "$here/$flow.yaml" --test-output-dir "$out" --debug-output "$out/debug-$flow-$attempt" \
      --format junit --output "maestro-ios-$flow-$attempt.xml" 2>&1 | tee "$console" || attempt_status=1
    last_failed=$attempt_status
    if (( attempt_status != 0 )); then
      # The line Maestro failed on, or its last, and the report's reason when that line lacks it.
      failure=$(grep -m 1 '^\[Failed\]' "$console" || tail -n 1 "$console")
      reason=$(reported_reason "maestro-ios-$flow-$attempt.xml") || reason=
      if [[ -n $reason && $failure != *"$reason"* ]]; then failure="$failure ($reason)"; fi
      failures+=("Attempt $attempt: $failure")
    fi
    if taskfest_crashed; then
      crashed=1
      result="TaskFest crashed, found after attempt $attempt"
      break
    fi
    if (( attempt_status == 0 )); then
      result="passed on attempt $attempt"
      break
    fi
    if (( attempt < 3 )); then
      echo "::warning title=$flow failed on attempt $attempt of 3::${failure//%/%25} -- run again on a restarted simulator (#699)."
    fi
  done
  [[ $result == passed* ]] || status=1
  {
    echo "- $flow: $result"
    for line in ${failures[@]+"${failures[@]}"}; do echo "  - $line"; done
  } >>"$summary"
  # How the simulator ended, and its log for the share: Photos or Safari, the share sheet, the
  # extension and the app it opens.
  xcrun simctl io "$udid" screenshot "$out/$flow-end.png" || true
  simulator_log "$started" "$out/$flow-simulator.log"
done
# A crash at the very end of the last flow is reported a few seconds later: by now, after the
# screenshot and the log.
if (( crashed == 0 )) && taskfest_crashed; then
  crashed=1
fi
if (( crashed == 1 )); then
  echo "::error title=TaskFest crashed::its crash report is in the artifact's crash-reports folder; a crash is never run again (#699)."
  echo "- TaskFest crashed: its crash report is in the artifact's crash-reports folder." >>"$summary"
  status=1
fi
exit $status
