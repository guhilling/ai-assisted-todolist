#!/usr/bin/env bash
# Says whether an Android flow failed because Maestro's own driver did, not the flow: exits 0 when
# any of the given files -- Maestro's console output, its JUnit report -- names one, 1 otherwise.
#
#   driver-failed.sh FILE [FILE ...]
#
# On the emulator the driver has failed its first call, deviceInfo, before any step ran (#445): only
# that call counts, since a run after a later one would start from a board, or a share, the first
# run had already changed. It has also not started at all (AndroidDriverTimeoutException, on #514's
# run), which is before any step too. run-on-emulator.sh runs a flow once more after these. An
# emulator that went away altogether is emulator-lost.sh's (#461): a flow cannot run again on it.
# The iOS share flows ask nothing of the kind: they run again after any failure but a crash of
# TaskFest's (ios/run-on-simulator.sh, #699).
set -uo pipefail

driver="DeviceCallFailedException: 'deviceInfo' failed|AndroidDriverTimeoutException"

# A file Maestro never wrote counts as saying nothing; with none at all, grep would read stdin.
(( $# > 0 )) || exit 1
grep -q -s -E "$driver" "$@"
# grep says 2 for a file it could not read; the script says 1 for anything but a driver failure.
(( $? == 0 ))
