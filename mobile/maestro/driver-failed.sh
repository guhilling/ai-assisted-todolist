#!/usr/bin/env bash
# Says whether a flow failed because Maestro's own driver did, not the flow: exits 0 when any of
# the given files -- Maestro's console output, its JUnit report, on iOS its own log and the XCTest
# runner's -- names one, 1 otherwise.
#
#   driver-failed.sh FILE [FILE ...]
#
# On a freshly booted simulator the driver sometimes starts too slowly, or goes away mid-tap,
# before anything is shared (#401): three of nineteen runs of main failed that way, none in the
# share. On the emulator it has failed its first call, deviceInfo, before any step ran (#445): only
# that call counts there, since a run after a later one would start from a board, or a share, the
# first run had already changed. It has also not started at all (AndroidDriverTimeoutException, on
# #514's run), which is before any step too. On the simulator, too, a tap on Open in iOS's question once hung in
# the XCTest runner while the app it opened was starting (#473): the runner gave the request up
# after 100 s, and Maestro failed the tap with an error of no name of its own -- "Unknown error" in
# its report. Only the three together count, so Maestro's log and the runner's are handed in with
# the others: an unknown error alone may be the flow's, and so may one after a request the runner
# gave up on earlier and got over -- so the tap must have failed within a minute after the runner
# gave a request up (16 s in that run). The runner's log is in UTC and Maestro's in the machine's
# time, which on GitHub's runners is UTC too; elsewhere they seldom match, and the failure is the
# flow's, the safe side. The runner has also, while Safari or Photos was in the foreground, found
# no app there and handed Maestro the home screen's elements instead, so that a check for Safari's
# toolbar, or for Photos' Share once a photo was tapped, waited in vain (#699). That counts only
# for those two checks, only before the run's first tap on Share completed -- a flow's second
# round checks them again after a share -- and only when one failed at most 30 s after the runner
# last said so: the runner said so on runs that passed too, and got over it, and an app that
# crashed after a share leaves the home screen in front as well, which must fail at once. The
# runners,
# ios/run-on-simulator.sh and run-on-emulator.sh, run a flow once more after these -- and the
# simulator's runner also after Photos stalling before TaskFest's extension started, which
# ios/share-stalled.sh finds (#533). An emulator that went away altogether is emulator-lost.sh's
# (#461): a flow cannot run again on it.
set -uo pipefail

# iOS's, then Android's.
driver="DeviceUnreachableException|IOSDriverTimeoutException|XCUITestServerError|DeviceCallFailedException: 'deviceInfo' failed|AndroidDriverTimeoutException"

# The XCTest runner giving a request up, Maestro's log on the tap that failed, and its report.
hung="handler error: Task timed out"
tap_failed="CliConsoleListener.onCommandFinished: Tap on .* FAILED"
unknown="<failure>Unknown error</failure>"

# The XCTest runner reading the home screen for want of a foreground app, a check before the share
# failing -- Safari's toolbar in ios/tap-share-link.yaml, Photos' Share in tap-share-photo.yaml --
# and the tap on Share after which a share has begun.
no_foreground="No foreground app found returning springboard app hierarchy"
checks='("[(]View Bookmarks.*|"Share" is visible)'
before_share="CliConsoleListener.onCommandFinished: Assert that $checks FAILED\$"
shared='CliConsoleListener.onCommandFinished: Tap on "Share" COMPLETED$'

# Whether a line matching $2 in Maestro's log came at most $3 seconds after the runner's log had
# one containing $1, by the time of day: seconds since midnight, a wrap past it included; with $4
# not empty, only a line before any matching $4 in the same log counts. The files are the rest.
failed_after() {
  local runner_said=$1 maestro_said=$2 within=$3 unless_after=$4
  shift 4
  # Only the files there are: awk, unlike grep -s, stops at one it cannot read.
  local readable=()
  for file in "$@"; do [[ -r $file ]] && readable+=("$file"); done
  (( ${#readable[@]} > 0 )) || return 1
  awk -v runner_said="$runner_said" -v maestro_said="$maestro_said" -v within="$within" \
    -v unless_after="$unless_after" '
    function seconds(time) { split(time, part, ":"); return part[1] * 3600 + part[2] * 60 + part[3] }
    FILENAME ~ /xctest_runner_[^\/]*\.log$/ && index($0, runner_said) { said[++n] = seconds($2) }
    FILENAME ~ /(^|\/)maestro\.log$/ && unless_after != "" && $0 ~ unless_after { late[FILENAME] = 1 }
    FILENAME ~ /(^|\/)maestro\.log$/ && !late[FILENAME] && $0 ~ maestro_said { failed[++m] = seconds($1) }
    END {
      for (i = 1; i <= n; i++) for (j = 1; j <= m; j++) {
        after = (failed[j] - said[i] + 86400) % 86400
        if (after <= within) exit 0
      }
      exit 1
    }' "${readable[@]}"
}

# The exceptions above are looked for in the console output and the report only: the logs also
# name ones Maestro got over, or an app's crash, and a flow failing after those is the flow's.
reports=()
for file in "$@"; do
  case $(basename "$file") in maestro.log | xctest_runner_*.log) ;; *) reports+=("$file") ;; esac
done

# A file Maestro never wrote counts as saying nothing; with none at all, grep would read stdin.
(( $# > 0 )) || exit 1
{ (( ${#reports[@]} > 0 )) && grep -q -s -E "$driver" "${reports[@]}"; } ||
  { grep -q -s -F "$unknown" "$@" && failed_after "$hung" "$tap_failed" 60 "" "$@"; } ||
  failed_after "$no_foreground" "$before_share" 30 "$shared" "$@"
# grep says 2 for a file it could not read; the script says 1 for anything but a driver failure.
(( $? == 0 ))
