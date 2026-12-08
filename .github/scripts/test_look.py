"""
Pins down mobile/maestro/look/, the app's side of the screenshots #731 matches it against the
design by: seed.sh puts the design's board on gunnar's, and run.sh takes the screenshots in light
and dark, a theme that fails leaving the other its own, and puts the emulator back as it was.

Each test runs a copy of the scripts with stand-ins for curl, adb and maestro, so neither a stack
nor an emulator is needed. seed.sh counts days with GNU date, which a Mac has as gdate.

Run with:  python3 -m unittest discover -s .github/scripts -p 'test_*.py'
"""

import os
import pathlib
import shutil
import subprocess
import tempfile
import unittest

LOOK = pathlib.Path(__file__).resolve().parents[2] / "mobile" / "maestro" / "look"

# Logs every request as "METHOD url body"; the board it reads holds tasks 11 and 12, and each task
# it adds gets the next id from 101. With $BOARD_FAILS, reading the board fails as curl --fail does.
CURL = """#!/usr/bin/env bash
method=GET url= data=
while (( $# )); do
  case $1 in
    -X) method=$2; shift ;;
    -d) data=$2; [[ $method == GET ]] && method=POST; shift ;;
    -H) shift ;;
    -*) ;;
    *) url=$1 ;;
  esac
  shift
done
case "$method $url" in
  *openid-connect/token*) echo '{"id_token":"T"}'; exit 0 ;;
esac
echo "$method $url $(jq -c . <<<"${data:-null}")" >> "$CALLS"
case "$method $url" in
  "GET http://localhost:3000/api/tasks")
    [[ -n ${BOARD_FAILS:-} ]] && exit 22
    echo '[{"id":11},{"id":12}]' ;;
  "POST http://localhost:3000/api/tasks") echo "{\\"id\\":$((100 + $(grep -c '^POST' "$CALLS")))}" ;;
  *) echo '{}' ;;
esac
"""

# Logs every call; one that $ADB_FAILS names fails, as an emulator gone offline does.
ADB = """#!/usr/bin/env bash
echo "adb $*" >> "$CALLS"
[[ -n ${ADB_FAILS:-} && "$*" == *"$ADB_FAILS"* ]] && exit 1
exit 0
"""

# Takes the flow's three screenshots where Maestro puts them, each holding the number of its run,
# and fails the runs of a theme that $FAILS names, as often as it names it: "light light" fails
# both of light's runs.
MAESTRO = """#!/usr/bin/env bash
theme=
for arg in "$@"; do [[ $arg == THEME=* ]] && theme=${arg#THEME=}; done
echo "maestro $theme" >> "$CALLS"
runs=$(grep -c "^maestro $theme$" "$CALLS")
shots="maestro-output/2026-12-08_1200$(grep -c '^maestro' "$CALLS")/The board/takeScreenshot"
mkdir -p "$shots"
for shot in 1-top 2-deleted 3-add; do echo "run $runs" > "$shots/look-$theme-$shot.png"; done
failing=$(tr ' ' '\\n' <<<"${FAILS:-}" | grep -c "^$theme$" || true)
(( runs <= failing )) && exit 1
exit 0
"""


def gnu_date():
    """The directory of a `date` that counts days as GNU's does, or None: a Mac's needs gdate."""
    if subprocess.run(["date", "-u", "-d", "1 days", "+%F"], capture_output=True).returncode == 0:
        return ""
    return shutil.which("gdate")


@unittest.skipUnless(shutil.which("bash") and shutil.which("jq") and gnu_date() is not None,
                     "needs bash, jq and GNU date")
class LookTest(unittest.TestCase):

    def setUp(self):
        self.work = tempfile.TemporaryDirectory()
        work = pathlib.Path(self.work.name)
        shutil.copytree(LOOK, work / "look")
        bin_dir = work / "bin"
        bin_dir.mkdir()
        stand_ins = {"curl": CURL, "adb": ADB, "maestro": MAESTRO}
        if gnu_date():
            stand_ins["date"] = f'#!/usr/bin/env bash\nexec "{gnu_date()}" "$@"\n'
        for name, script in stand_ins.items():
            (bin_dir / name).write_text(script)
            (bin_dir / name).chmod(0o755)
        self.calls = work / "calls"
        self.calls.touch()
        self.env = {"PATH": f"{bin_dir}:{os.environ['PATH']}", "CALLS": str(self.calls)}

    def tearDown(self):
        self.work.cleanup()

    def run_script(self, name, **env):
        return subprocess.run(["bash", str(pathlib.Path(self.work.name) / "look" / name)],
                              cwd=self.work.name, env={**self.env, **env},
                              capture_output=True, text=True, timeout=60).returncode

    def requests(self, method):
        return [call for call in self.calls.read_text().splitlines() if call.startswith(method + " ")]

    def screenshots(self):
        look = pathlib.Path(self.work.name) / "maestro-output" / "look"
        return sorted(path.name for path in look.glob("*.png"))

    def test_seeding_clears_the_board_and_adds_the_designs_nine_tasks(self):
        status = self.run_script("seed.sh")

        self.assertEqual(status, 0)
        self.assertEqual(self.requests("DELETE"), ["DELETE http://localhost:3000/api/tasks/11 null",
                                                   "DELETE http://localhost:3000/api/tasks/12 null"])
        self.assertEqual(len(self.requests("POST")), 9)

    def test_the_overdue_task_and_the_done_ones_are_added_due_today_and_then_changed(self):
        self.run_script("seed.sh")

        changed = self.requests("PUT")
        self.assertEqual(len(changed), 3)
        self.assertIn('"description":"Reply to the landlord about the heating"', changed[0])
        self.assertIn('"state":"DONE"', changed[1])
        self.assertIn('"state":"DONE"', changed[2])
        for post in self.requests("POST"):
            self.assertIn('"state":"TODO"', post)

    def test_a_board_that_cannot_be_read_stops_the_seeding(self):
        status = self.run_script("seed.sh", BOARD_FAILS="1")

        self.assertNotEqual(status, 0)
        self.assertEqual(self.requests("POST"), [])

    def test_both_themes_leave_their_screenshots_and_the_emulator_as_it_was(self):
        status = self.run_script("run.sh")

        self.assertEqual(status, 0)
        self.assertEqual(len(self.screenshots()), 6)
        calls = self.calls.read_text()
        self.assertIn("adb shell cmd uimode night yes", calls)
        self.assertTrue(calls.rstrip().endswith("adb shell wm density reset"))

    def test_a_theme_that_fails_once_is_tried_again(self):
        status = self.run_script("run.sh", FAILS="light")

        self.assertEqual(status, 0)
        self.assertEqual(self.calls.read_text().splitlines().count("maestro light"), 2)

    def test_the_screenshots_kept_are_the_last_attempts(self):
        self.run_script("run.sh", FAILS="light")

        look = pathlib.Path(self.work.name) / "maestro-output" / "look"
        self.assertEqual((look / "look-light-1-top.png").read_text().strip(), "run 2")

    def test_a_theme_the_emulator_cannot_be_switched_to_leaves_the_other_its_screenshots(self):
        status = self.run_script("run.sh", ADB_FAILS="uimode night no")

        self.assertEqual(status, 1)
        self.assertNotIn("maestro light", self.calls.read_text())
        self.assertIn("look-dark-3-add.png", self.screenshots())

    def test_a_theme_that_fails_twice_leaves_the_other_its_screenshots(self):
        status = self.run_script("run.sh", FAILS="light light")

        self.assertEqual(status, 1)
        self.assertIn("look-dark-2-deleted.png", self.screenshots())
        self.assertIn("adb shell wm size reset", self.calls.read_text())


if __name__ == "__main__":
    unittest.main()
