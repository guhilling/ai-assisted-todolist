"""
Pins down the case mobile/maestro/driver-failed.sh learnt for #699: on the iPhone simulator,
Maestro's XCTest runner now and then finds no app in the foreground while Safari is there, logs
"No foreground app found returning springboard app hierarchy", and hands Maestro the home screen's
elements instead of Safari's. A check for Safari's toolbar then waits in vain and fails, although
the screenshot shows the toolbar. run-on-simulator.sh runs the flow once more after that, so the
script must say "the driver's" when a command failed while the runner was reading the home screen,
and not when the runner had found Safari again long before a command failed by itself.

Each test hands the script files named and written the way Maestro and its runner write them:
Maestro's console output, its JUnit report, its own log and the XCTest runner's.
test_maestro_driver_failed.py and test_maestro_runner_hung.py have the script's other cases.

Run with:  python3 -m unittest discover -s .github/scripts -p 'test_*.py'
"""

import pathlib
import subprocess
import tempfile
import unittest

SCRIPT = pathlib.Path(__file__).resolve().parents[2] / "mobile" / "maestro" / "driver-failed.sh"

# The console of run 46543864552's third attempt.
CONSOLE = """\
Waiting for flows to complete...
[Failed] Share a link from Safari into the app through iOS's share sheet (1m 44s) \
(Assertion is false: "(View Bookmarks.*|More|Page Menu)" is visible)

1/1 Flow Failed
"""
# Its report.
ASSERTION = """\
<testcase id="Share a link from Safari into the app through iOS's share sheet" status="ERROR">
  <failure>Assertion is false: "(View Bookmarks.*|More|Page Menu)" is visible</failure>
</testcase>
"""
# Maestro's log on it.
CHECK_FAILED = (
    "01:30:49.989 [ INFO] maestro.cli.runner.CliConsoleListener.onCommandStart: "
    "Assert that \"(View Bookmarks.*|More|Page Menu)\" is visible RUNNING\n"
    "01:31:53.579 [ INFO] maestro.cli.runner.CliConsoleListener.onCommandFinished: "
    "Assert that \"(View Bookmarks.*|More|Page Menu)\" is visible FAILED\n"
    "01:31:53.585 [ERROR] maestro.orchestra.Orchestra.executeCommands: [Command execution] "
    "CommandFailed: Assertion is false: \"(View Bookmarks.*|More|Page Menu)\" is visible\n"
)
# Its XCTest runner's log, from the check's start to its end: the home screen throughout.
SPRINGBOARD = (
    "2026-12-01 01:30:36.645311+0000 maestro-driver-iosUITests-Runner[23268:74082] "
    "Detected running apps: [\"com.apple.mobilesafari\"]\n"
    "2026-12-01 01:30:36.647057+0000 maestro-driver-iosUITests-Runner[23268:74082] "
    "No foreground app found returning springboard app hierarchy\n"
    "2026-12-01 01:31:50.692927+0000 maestro-driver-iosUITests-Runner[23268:74082] "
    "No foreground app found returning springboard app hierarchy\n"
)
# A runner's log where Safari was found.
SAFARI = (
    "2026-12-01 01:31:50.692927+0000 maestro-driver-iosUITests-Runner[23268:74082] "
    "Detected running apps: [\"com.apple.mobilesafari\"]\n"
)
RUNNER_LOG = "xctest_runner_2026-12-01_012937.log"


class ForegroundLostTest(unittest.TestCase):

    def run_on(self, files):
        """Runs the script on one file per name and content; returns its exit status."""
        with tempfile.TemporaryDirectory() as work:
            paths = []
            for name, content in files.items():
                path = pathlib.Path(work) / name
                path.write_text(content)
                paths.append(str(path))
            return subprocess.run(["bash", str(SCRIPT), *paths], capture_output=True).returncode

    def lost(self, **overrides):
        """The files of run 46543864552's third attempt; an override of None leaves one out."""
        files = {"console.txt": CONSOLE, "report.xml": ASSERTION, "maestro.log": CHECK_FAILED,
                 RUNNER_LOG: SPRINGBOARD}
        files.update(overrides)
        return {name: content for name, content in files.items() if content is not None}

    def test_a_check_failing_while_the_runner_reads_the_home_screen_is_the_drivers(self):
        self.assertEqual(self.run_on(self.lost()), 0)

    def test_a_failed_check_with_safari_found_is_the_flows(self):
        self.assertEqual(self.run_on(self.lost(**{RUNNER_LOG: SAFARI})), 1)
        self.assertEqual(self.run_on(self.lost(**{RUNNER_LOG: None})), 1)

    def test_the_home_screen_long_before_the_failed_check_is_the_flows(self):
        # The runner found Safari again, as on main's green run of #699, and the flow went on to
        # fail by itself a minute later.
        earlier = SPRINGBOARD.replace("01:31:50.692927", "01:30:50.692927")
        self.assertEqual(self.run_on(self.lost(**{RUNNER_LOG: earlier})), 1)

    def test_the_home_screen_needs_a_command_that_failed(self):
        self.assertEqual(self.run_on(self.lost(**{"maestro.log": None})), 1)
        passed = CHECK_FAILED.replace("visible FAILED", "visible COMPLETED")
        self.assertEqual(self.run_on(self.lost(**{"maestro.log": passed})), 1)

    def test_the_message_in_maestros_own_log_alone_is_the_flows(self):
        # Only the runner's log says which hierarchy it handed over.
        self.assertEqual(self.run_on(self.lost(**{
            RUNNER_LOG: None, "maestro.log": CHECK_FAILED + SPRINGBOARD})), 1)

    def test_the_home_screen_when_the_app_did_not_come_up_is_the_flows(self):
        # An app that crashed on its start after the share leaves the home screen in front, and the
        # runner says so then too: run again, the crash would be hidden. Only the check for
        # Safari's toolbar, before anything is shared, counts.
        sign_in = CHECK_FAILED.replace('"(View Bookmarks.*|More|Page Menu)"',
                                       '"Sign in with Keycloak"')
        self.assertEqual(self.run_on(self.lost(**{"maestro.log": sign_in})), 1)

    def test_an_earlier_failed_command_the_flow_got_over_is_not_the_toolbars(self):
        optional = (
            "01:31:50.900 [ INFO] maestro.cli.runner.CliConsoleListener.onCommandFinished: "
            "Tap on \"Open\" FAILED\n"
        )
        self.assertEqual(self.run_on(self.lost(**{"maestro.log": optional})), 1)

    def test_the_home_screen_up_to_30_s_before_the_failed_check(self):
        at = lambda time: SPRINGBOARD.replace("01:31:50.692927", time)
        self.assertEqual(self.run_on(self.lost(**{RUNNER_LOG: at("01:31:24.579000")})), 0)
        self.assertEqual(self.run_on(self.lost(**{RUNNER_LOG: at("01:31:22.579000")})), 1)

    def test_the_home_screen_just_before_midnight(self):
        before = SPRINGBOARD.replace("01:31:50.692927", "23:59:50.000000")
        after = CHECK_FAILED.replace("01:31:53.579", "00:00:03.000")
        self.assertEqual(self.run_on(self.lost(**{RUNNER_LOG: before, "maestro.log": after})), 0)


if __name__ == "__main__":
    unittest.main()
