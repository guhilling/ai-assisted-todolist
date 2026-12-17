"""
Pins down mobile/maestro/driver-failed.sh, which tells a failure of Maestro's own driver from a
failure of the flow. mobile-ci.yml runs an Android flow once more after the first kind only
(#445): the emulator's driver has failed its first call, or never started, before any step ran. A flow that
fails a check still fails at once. The iOS share flows no longer ask it: they run again after any
failure but a crash of TaskFest's (#699, test_run_on_simulator.py).

Each test hands the script files written the way Maestro writes them: its console output and its
JUnit report.

Run with:  python3 -m unittest discover -s .github/scripts -p 'test_*.py'
"""

import pathlib
import subprocess
import tempfile
import unittest

SCRIPT = pathlib.Path(__file__).resolve().parents[2] / "mobile" / "maestro" / "driver-failed.sh"

ASSERTION = """\
<testcase id="Share a photo" status="ERROR">
  <failure>Assertion is false: "Task title" is visible</failure>
</testcase>
"""
ANDROID_DEVICE_CALL = """\
<testcase id="Sign in and see the board" status="ERROR">
  <failure>maestro.android.DeviceCallFailedException: 'deviceInfo' failed: INTERNAL - error in frame handler
\tat maestro.android.AndroidDeviceConnectionModelKt.orThrow(AndroidDeviceConnectionModel.kt:79)
\tat maestro.drivers.AndroidDriver.deviceInfo(AndroidDriver.kt:205)
</failure>
</testcase>
"""
PASSED = '<testcase id="Share a photo" status="SUCCESS"/>\n'


class DriverFailedTest(unittest.TestCase):

    def run_on(self, *contents):
        """Runs the script on one file per content; returns its exit status."""
        with tempfile.TemporaryDirectory() as work:
            files = []
            for n, content in enumerate(contents):
                path = pathlib.Path(work) / f"file-{n}"
                path.write_text(content)
                files.append(str(path))
            return subprocess.run(["bash", str(SCRIPT), *files], capture_output=True).returncode

    def test_the_android_driver_failing_a_call(self):
        self.assertEqual(self.run_on("[Failed] Sign in and see the board (183ms)\n", ANDROID_DEVICE_CALL), 0)

    def test_the_android_driver_failing_its_first_call_said_only_on_the_console(self):
        # Maestro may write no report when it never got going.
        self.assertEqual(self.run_on("maestro.android.DeviceCallFailedException: 'deviceInfo' failed: "
                                     "INTERNAL - error in frame handler\n"), 0)

    def test_the_android_driver_not_starting_in_time(self):
        # Before any step ran, so a second run starts where the first would have (on #514's run).
        self.assertEqual(self.run_on(
            "Maestro Android driver did not start up in time on emulator [ emulator-5554 ] "
            "(driver port 40067)\n"
            "maestro.MaestroDriverStartupException$AndroidDriverTimeoutException: Maestro Android "
            "driver did not start up in time on emulator [ emulator-5554 ] (driver port 40067)\n"
            "\tat maestro.drivers.AndroidDriver.awaitLaunch(AndroidDriver.kt:167)\n"), 0)

    def test_the_android_driver_failing_mid_flow_is_the_flows(self):
        # A step may already have changed the board, or used up a share: run again, it would not
        # start where the first run did.
        self.assertEqual(self.run_on(ANDROID_DEVICE_CALL.replace("'deviceInfo'", "'tap'")), 1)

    def test_a_failed_check_is_the_flows(self):
        self.assertEqual(self.run_on("[Failed] Share a photo (2m 36s)\n", ASSERTION), 1)

    def test_a_passed_flow(self):
        self.assertEqual(self.run_on(PASSED), 1)

    def test_a_file_that_is_missing_is_no_driver_failure(self):
        # Maestro writes no report when it never got going; its console output still says why.
        self.assertEqual(self.run_on(), 1)
        self.assertEqual(subprocess.run(["bash", str(SCRIPT), "/nonexistent/report.xml"],
                                        capture_output=True).returncode, 1)


if __name__ == "__main__":
    unittest.main()
