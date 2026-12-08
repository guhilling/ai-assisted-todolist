"""
Pins down how mobile/maestro/ios/run-on-simulator.sh retries the iOS share flows (#699): a flow
that fails runs again, up to three attempts, each retry on a freshly restarted simulator, whatever
the failure was, except TaskFest crashing. A crash report of TaskFest's, the app's or its share
extension's, written while the flows ran fails them at once, and is kept in the artifact.

Each test runs a copy of the script with stand-ins for xcrun and maestro, so no simulator is
needed. The stand-in for maestro passes or fails each attempt of a flow as $OUTCOMES says, and
writes a crash report the way macOS does for a simulator's process that crashed: a file of its own,
whose first line names the bundle.

Run with:  python3 -m unittest discover -s .github/scripts -p 'test_*.py'
"""

import os
import pathlib
import shutil
import subprocess
import tempfile
import time
import unittest

SCRIPT = pathlib.Path(__file__).resolve().parents[2] / "mobile" / "maestro" / "ios" / "run-on-simulator.sh"

# Logs every call; the simulators it lists are one iPhone 18 Pro. With $BOOT_FAILS set, the
# simulator does not boot again once shut down. Anything else just succeeds.
XCRUN = """#!/usr/bin/env bash
if [[ "$*" == *bootstatus* && -n ${BOOT_FAILS:-} ]] && grep -q "simctl shutdown" "$CALLS"; then
  echo "xcrun $*" >> "$CALLS"
  exit 1
fi
echo "xcrun $*" >> "$CALLS"
if [[ "$*" == *"list devices available -j"* ]]; then
  echo '{"devices": {"com.apple.CoreSimulator.SimRuntime.iOS-27-2":
    [{"name": "iPhone 18 Pro", "udid": "SIMULATOR"}]}}'
fi
exit 0
"""

# Runs the flow named by the .yaml among its arguments, as the next of that flow's $OUTCOMES says:
# "share-photo=fail,pass share-link=crash". A flow not named there passes, as the warm-ups do. Its
# JUnit report goes where --output says.
MAESTRO = """#!/usr/bin/env bash
report_to=
previous=
for arg in "$@"; do
  [[ $arg == *.yaml ]] && flow=$(basename "$arg" .yaml)
  [[ $previous == --output ]] && report_to=$arg
  previous=$arg
done
[[ -z $report_to ]] || echo '<testsuites/>' > "$report_to"
runs=$(grep -c "^maestro $flow$" "$CALLS")
echo "maestro $flow" >> "$CALLS"
list=
for spec in ${OUTCOMES:-}; do [[ $spec == "$flow="* ]] && list=${spec#*=}; done
IFS=, read -r -a outcomes <<< "$list"
outcome=${outcomes[$runs]:-pass}
report() { printf '{"app_name":"%s","bundleID":"%s","name":"%s"}\\n{}\\n' "$1" "$2" "$1" \\
  > "$CRASH_REPORTS/$1-$flow-$runs.ips"; }
case $outcome in
  crash*) report "TaskFest Dev" de.hilling.taskfest.dev ;;
  extension-crash*) report expo-sharing-extension de.hilling.taskfest.dev.expo-sharing-extension ;;
  photos-crash*) report MobileSlideShow com.apple.mobileslideshow ;;
esac
# Failures whose reason is in the JUnit report too, as real Maestro writes it: when its driver goes
# away, the console says no more than how long the flow ran.
case $outcome in
  driver-lost)
    echo "[Failed] $flow (18s)"
    printf '<testsuites><testsuite><testcase><failure>%s\\n\\tat %s</failure></testcase></testsuite></testsuites>\\n' \\
      'maestro.DeviceUnreachableException: Device became unreachable during deviceInfo' \\
      'maestro.drivers.IOSDriver.runDeviceCall(IOSDriver.kt:658)' > "$report_to"
    exit 1 ;;
  fail-reported)
    echo "[Failed] $flow (Assertion is false: \\"Sign in with Keycloak\\" is visible)"
    echo '<testsuites><testsuite><testcase><failure>Assertion is false: &quot;Sign in with Keycloak&quot; is visible</failure></testcase></testsuite></testsuites>' > "$report_to"
    exit 1 ;;
  no-report)
    echo "[Failed] $flow (18s)"
    rm -f "$report_to"
    exit 1 ;;
  broken-report)
    echo "[Failed] $flow (18s)"
    echo '<testsuites><testsuite><testcase><failure>maestro.Device' > "$report_to"
    exit 1 ;;
esac
if [[ $outcome == pass || $outcome == *-passed ]]; then
  echo "[Passed] $flow"
  exit 0
fi
echo "[Failed] $flow (Assertion is false: \\"Sign in with Keycloak\\" is visible)"
exit 1
"""


@unittest.skipUnless(shutil.which("bash") and shutil.which("python3"), "needs bash and python3")
class RunOnSimulatorTest(unittest.TestCase):

    def setUp(self):
        self.work = tempfile.TemporaryDirectory()
        work = pathlib.Path(self.work.name)
        scripts = work / "maestro" / "ios"
        scripts.mkdir(parents=True)
        shutil.copy(SCRIPT, scripts / SCRIPT.name)
        bin_dir = work / "bin"
        bin_dir.mkdir()
        for name, script in (("xcrun", XCRUN), ("maestro", MAESTRO)):
            (bin_dir / name).write_text(script)
            (bin_dir / name).chmod(0o755)
        self.out = work / "out"
        self.reports = work / "reports"
        self.reports.mkdir()
        self.calls = work / "calls"
        self.calls.touch()
        self.summary = work / "summary.md"
        self.env = {
            "PATH": f"{bin_dir}:{os.environ['PATH']}",
            "CALLS": str(self.calls),
            "MAESTRO_OUTPUT": str(self.out),
            "CRASH_REPORTS": str(self.reports),
            "GITHUB_STEP_SUMMARY": str(self.summary),
        }

    def tearDown(self):
        self.work.cleanup()

    def share(self, outcomes=""):
        """Runs the script; hands back its exit status and what it printed."""
        result = subprocess.run(
            ["bash", str(pathlib.Path(self.work.name) / "maestro" / "ios" / SCRIPT.name), "TaskFestDev.app"],
            cwd=self.work.name, env={**self.env, "OUTCOMES": outcomes},
            capture_output=True, text=True, timeout=60)
        return result.returncode, result.stdout

    def attempts(self, flow):
        return self.calls.read_text().splitlines().count(f"maestro {flow}")

    def test_flows_that_pass_run_once_each(self):
        status, printed = self.share()

        self.assertEqual(status, 0)
        self.assertEqual((self.attempts("share-photo"), self.attempts("share-link")), (1, 1))
        self.assertNotIn("::warning", printed)

    def test_a_flow_that_fails_twice_and_then_passes_passes_with_a_warning_for_each_retry(self):
        status, printed = self.share("share-link=fail,fail,pass")

        self.assertEqual(status, 0)
        self.assertEqual(self.attempts("share-link"), 3)
        self.assertEqual(printed.count("::warning title=share-link failed"), 2)

    def test_a_flow_that_fails_three_times_fails_and_the_other_still_runs(self):
        status, _ = self.share("share-photo=fail,fail,fail")

        self.assertEqual(status, 1)
        self.assertEqual((self.attempts("share-photo"), self.attempts("share-link")), (3, 1))

    def before_each_attempt(self):
        """What was called before each attempt of a share, since the attempt before, by flow."""
        before = {}
        since_attempt = []
        for call in self.calls.read_text().splitlines():
            if call.startswith("maestro share-"):
                before.setdefault(call.removeprefix("maestro "), []).append(since_attempt)
                since_attempt = []
            else:
                since_attempt.append(call)
        return before

    def test_a_retry_starts_on_a_restarted_simulator_warmed_up_again(self):
        self.share("share-photo=fail,pass")

        photo_first, photo_retry = self.before_each_attempt()["share-photo"]
        self.assertIn("xcrun simctl terminate SIMULATOR de.hilling.taskfest.dev", photo_first)
        self.assertNotIn("xcrun simctl shutdown SIMULATOR", photo_first)
        restarted = photo_retry.index("xcrun simctl shutdown SIMULATOR")
        self.assertIn("maestro warm-up-app", photo_retry[restarted:])
        self.assertIn("maestro warm-up-photos", photo_retry[restarted:])

    def test_a_flow_after_one_that_passed_starts_with_the_apps_closed(self):
        self.share("share-photo=fail,pass")

        (link_first,) = self.before_each_attempt()["share-link"]
        self.assertIn("xcrun simctl terminate SIMULATOR de.hilling.taskfest.dev", link_first)
        self.assertNotIn("xcrun simctl shutdown SIMULATOR", link_first)

    def test_a_flow_after_one_that_failed_starts_on_a_restarted_simulator(self):
        # Whatever the failed flow left, iOS's question say, must not meet the next flow's share.
        self.share("share-photo=fail,fail,fail")

        (link_first,) = self.before_each_attempt()["share-link"]
        self.assertIn("xcrun simctl shutdown SIMULATOR", link_first)

    def test_a_simulator_that_does_not_restart_does_not_end_the_run(self):
        self.env["BOOT_FAILS"] = "1"

        status, printed = self.share("share-photo=fail,pass")

        self.assertEqual(status, 0)
        self.assertIn("::warning title=The simulator did not restart", printed)

    def test_each_attempt_keeps_its_own_report(self):
        self.share("share-link=fail,pass")

        work = pathlib.Path(self.work.name)
        self.assertTrue((work / "maestro-ios-share-link-1.xml").exists())
        self.assertTrue((work / "maestro-ios-share-link-2.xml").exists())

    def test_a_crash_of_taskfest_fails_at_once_and_keeps_the_report(self):
        status, printed = self.share("share-photo=crash")

        self.assertEqual(status, 1)
        self.assertEqual((self.attempts("share-photo"), self.attempts("share-link")), (1, 0))
        self.assertIn("::error title=TaskFest crashed", printed)
        self.assertTrue(list((self.out / "crash-reports").glob("TaskFest Dev-*.ips")))

    def test_a_crash_of_the_share_extension_fails_at_once(self):
        status, _ = self.share("share-link=extension-crash")

        self.assertEqual(status, 1)
        self.assertEqual(self.attempts("share-link"), 1)

    def test_a_crash_of_taskfest_fails_a_flow_that_passed(self):
        status, printed = self.share("share-link=crash-passed")

        self.assertEqual(status, 1)
        self.assertIn("::error title=TaskFest crashed", printed)

    def test_another_apps_crash_is_retried(self):
        status, _ = self.share("share-photo=photos-crash,pass")

        self.assertEqual(status, 0)
        self.assertEqual(self.attempts("share-photo"), 2)

    def test_a_crash_report_from_before_the_run_does_not_count(self):
        old = self.reports / "TaskFest Dev-earlier.ips"
        old.write_text('{"app_name":"TaskFest Dev","bundleID":"de.hilling.taskfest.dev"}\n{}\n')
        an_hour_ago = time.time() - 3600
        os.utime(old, (an_hour_ago, an_hour_ago))

        status, _ = self.share()

        self.assertEqual(status, 0)

    def test_the_step_summary_says_how_many_attempts_each_flow_took(self):
        self.share("share-link=fail,pass")

        summary = self.summary.read_text()
        self.assertIn("share-photo: passed on attempt 1", summary)
        self.assertIn("share-link: passed on attempt 2", summary)
        self.assertIn('Attempt 1: [Failed] share-link (Assertion is false: "Sign in with Keycloak" is visible)',
                      summary)

    def test_the_reason_only_the_report_gives_is_in_the_summary_and_the_warning(self):
        status, printed = self.share("share-link=driver-lost,pass")

        self.assertEqual(status, 0)
        reason = "maestro.DeviceUnreachableException: Device became unreachable during deviceInfo"
        self.assertIn(f"Attempt 1: [Failed] share-link (18s) ({reason})\n", self.summary.read_text())
        self.assertIn(reason, printed)

    def test_a_reason_the_console_gives_too_is_given_once(self):
        self.share("share-link=fail-reported,pass")

        self.assertIn('Attempt 1: [Failed] share-link (Assertion is false: "Sign in with Keycloak" is visible)\n',
                      self.summary.read_text())

    def test_a_report_missing_or_half_written_adds_nothing_and_the_run_goes_on(self):
        status, _ = self.share("share-link=no-report,broken-report,pass")

        self.assertEqual(status, 0)
        summary = self.summary.read_text()
        self.assertIn("Attempt 1: [Failed] share-link (18s)\n", summary)
        self.assertIn("Attempt 2: [Failed] share-link (18s)\n", summary)

    def test_the_step_summary_after_a_crash(self):
        self.share("share-photo=crash")

        summary = self.summary.read_text()
        self.assertIn("share-photo: TaskFest crashed, found after attempt 1", summary)
        self.assertIn("Attempt 1: [Failed] share-photo", summary)
        self.assertIn("share-link: not run, as TaskFest had crashed", summary)


if __name__ == "__main__":
    unittest.main()
