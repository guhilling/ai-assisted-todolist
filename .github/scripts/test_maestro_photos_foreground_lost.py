"""
Pins down the second check mobile/maestro/driver-failed.sh counts as the driver's when Maestro's
XCTest runner finds no app in the foreground (#699): Photos' *Share*, which
mobile/maestro/ios/tap-share-photo.yaml looks for once it has tapped the first photo. On #704's
privacy run (46763128615) the runner saw Photos running throughout, logged "No foreground app found
returning springboard app hierarchy" for the whole minute the flow tapped the grid, and handed
Maestro the home screen's elements, so no tap found a photo and the check for Share failed, with
the grid on the screenshot. Like the check for Safari's toolbar, it comes before anything is
shared, so run-on-simulator.sh may run the flow once more. A check after the share -- TaskFest's
question or its sign-in -- still fails at once: an app that crashed leaves the home screen in front
too.

test_maestro_foreground_lost.py has the toolbar's case, which these mirror.

Run with:  python3 -m unittest discover -s .github/scripts -p 'test_*.py'
"""

import pathlib
import subprocess
import tempfile
import unittest

SCRIPT = pathlib.Path(__file__).resolve().parents[2] / "mobile" / "maestro" / "driver-failed.sh"

# The console of run 46763128615's photo flow.
CONSOLE = """\
Waiting for flows to complete...
[Failed] Share a photo into the app through iOS's share sheet (1m 34s) \
(Assertion is false: "Share" is visible)

1/1 Flow Failed
"""
# Its report.
ASSERTION = """\
<testcase id="Share a photo into the app through iOS's share sheet" status="ERROR">
  <failure>Assertion is false: "Share" is visible</failure>
</testcase>
"""
# Maestro's log on it: the last tap on the grid found nothing, then the check failed.
CHECK_FAILED = (
    "23:05:56.056 [ INFO] maestro.cli.runner.CliConsoleListener.onCommandFinished: "
    "Tap on (Optional) \"Photo, .*\", Index: 0 WARNED\n"
    "23:06:05.322 [ INFO] maestro.cli.runner.CliConsoleListener.onCommandStart: "
    "Assert that \"Share\" is visible RUNNING\n"
    "23:06:15.768 [ INFO] maestro.cli.runner.CliConsoleListener.onCommandFinished: "
    "Assert that \"Share\" is visible FAILED\n"
    "23:06:15.770 [ERROR] maestro.orchestra.Orchestra.executeCommands: [Command execution] "
    "CommandFailed: Assertion is false: \"Share\" is visible\n"
)
# Its XCTest runner's log: Photos running, the home screen handed over, to the end.
SPRINGBOARD = (
    "2026-12-01 23:05:16.401100+0000 maestro-driver-iosUITests-Runner[15764:56729] "
    "Detected running apps: [\"com.apple.mobileslideshow\"]\n"
    "2026-12-01 23:05:16.402291+0000 maestro-driver-iosUITests-Runner[15764:56729] "
    "No foreground app found returning springboard app hierarchy\n"
    "2026-12-01 23:06:15.333579+0000 maestro-driver-iosUITests-Runner[15764:56729] "
    "No foreground app found returning springboard app hierarchy\n"
)
# A runner's log where Photos was found.
PHOTOS = (
    "2026-12-01 23:06:15.333579+0000 maestro-driver-iosUITests-Runner[15764:56729] "
    "Detected running apps: [\"com.apple.mobileslideshow\"]\n"
)
RUNNER_LOG = "xctest_runner_2026-12-01_230408.log"


class PhotosForegroundLostTest(unittest.TestCase):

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
        """The files of run 46763128615's photo flow; an override of None leaves one out."""
        files = {"console.txt": CONSOLE, "report.xml": ASSERTION, "maestro.log": CHECK_FAILED,
                 RUNNER_LOG: SPRINGBOARD}
        files.update(overrides)
        return {name: content for name, content in files.items() if content is not None}

    def test_the_share_check_failing_while_the_runner_reads_the_home_screen_is_the_drivers(self):
        self.assertEqual(self.run_on(self.lost()), 0)

    def test_a_failed_share_check_with_photos_found_is_the_flows(self):
        self.assertEqual(self.run_on(self.lost(**{RUNNER_LOG: PHOTOS})), 1)
        self.assertEqual(self.run_on(self.lost(**{RUNNER_LOG: None})), 1)

    def test_the_home_screen_up_to_30_s_before_the_share_check(self):
        at = lambda time: SPRINGBOARD.replace("23:06:15.333579", time)
        self.assertEqual(self.run_on(self.lost(**{RUNNER_LOG: at("23:05:46.768000")})), 0)
        self.assertEqual(self.run_on(self.lost(**{RUNNER_LOG: at("23:05:44.768000")})), 1)

    def test_a_check_after_the_share_is_the_flows(self):
        # TaskFest's question or its sign-in not seen: the extension or the app failed, or the app
        # crashed and left the home screen in front. Run again, that would be hidden.
        for after in ('"(Open in .TaskFest Dev.\\?|Sign in with Keycloak)"',
                      '"Sign in with Keycloak"', '"Preparing.*"'):
            failed = CHECK_FAILED.replace('"Share"', after)
            self.assertEqual(self.run_on(self.lost(**{"maestro.log": failed})), 1, after)

    def test_a_check_for_another_text_starting_with_share_is_the_flows(self):
        # Only Photos' own Share, the exact check of tap-share-photo.yaml.
        failed = CHECK_FAILED.replace('"Share"', '"Share Extension"')
        self.assertEqual(self.run_on(self.lost(**{"maestro.log": failed})), 1)

    def test_the_share_check_needs_a_check_that_failed(self):
        passed = CHECK_FAILED.replace("visible FAILED", "visible COMPLETED")
        self.assertEqual(self.run_on(self.lost(**{"maestro.log": passed})), 1)

    def test_photos_stalling_is_not_the_drivers(self):
        # share-photo.yaml's own check on Photos still preparing, as Maestro logs it; share-stalled.sh
        # is the one that says whether that runs again.
        stalled = CHECK_FAILED.replace('"Share" is visible', '"Preparing.*" is not visible')
        self.assertEqual(self.run_on(self.lost(**{"maestro.log": stalled})), 1)

    def test_photos_detected_does_not_matter_only_the_runners_message(self):
        # The runner saw Photos running throughout and still handed over the home screen.
        self.assertEqual(self.run_on(self.lost(**{RUNNER_LOG: PHOTOS + SPRINGBOARD})), 0)


class AfterAShareTest(unittest.TestCase):
    """share-photo.yaml and share-link.yaml share a second time when the first share brought
    nothing (#401, #533), and their second round checks for Share or the toolbar again. By then
    a share was made: a crash of TaskFest after it leaves the home screen in front, the runner
    says so, and the check fails -- the flow's, not to be run again. A tap on Share that completed
    is where a round's share begins."""

    SHARED = (
        "23:05:10.000 [ INFO] maestro.cli.runner.CliConsoleListener.onCommandFinished: "
        "Tap on \"Share\" COMPLETED\n"
    )
    run_on = PhotosForegroundLostTest.run_on
    lost = PhotosForegroundLostTest.lost
    TOOLBAR = CHECK_FAILED.replace('"Share" is visible', '"(View Bookmarks.*|More|Page Menu)" is visible')

    def test_the_share_check_after_a_share_is_the_flows(self):
        self.assertEqual(self.run_on(self.lost(**{"maestro.log": self.SHARED + CHECK_FAILED})), 1)

    def test_the_toolbar_check_after_a_share_is_the_flows(self):
        self.assertEqual(self.run_on(self.lost(**{"maestro.log": self.SHARED + self.TOOLBAR})), 1)

    def test_the_toolbar_check_before_any_share_is_the_drivers(self):
        self.assertEqual(self.run_on(self.lost(**{"maestro.log": self.TOOLBAR})), 0)

    def test_a_share_that_did_not_complete_does_not_count(self):
        warned = self.SHARED.replace("COMPLETED", "FAILED")
        self.assertEqual(self.run_on(self.lost(**{"maestro.log": warned + CHECK_FAILED})), 0)


if __name__ == "__main__":
    unittest.main()
