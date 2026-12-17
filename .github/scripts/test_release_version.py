"""
Pins down which version cut-release.yml gives the next release (#297), without git or oasdiff.

The changes below are oasdiff's own `changelog --format json` output, trimmed of the source
positions: v0.17.0's API against main's (an addition), the same the other way round (a removal),
and main's against itself.

Run with:  python3 -m unittest discover -s .github/scripts -p 'test_*.py'
"""

import contextlib
import importlib.util
import io
import json
import os
import pathlib
import re
import tempfile
import unittest
from unittest import mock

_spec = importlib.util.spec_from_file_location(
    "release_version", pathlib.Path(__file__).with_name("release-version.py"))
release = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(release)

ADDED = [{
    "id": "response-required-property-added",
    "text": "added the required property `minimumAppVersion` to the response with the `200` status",
    "level": 1, "operation": "GET", "path": "/api/version", "section": "paths",
}]
REMOVED = [
    {
        "id": "response-required-property-removed",
        "text": "removed the required property `minimumAppVersion` from the response with the `200` status",
        "level": 3, "operation": "GET", "path": "/api/version", "section": "paths",
    },
    {
        "id": "api-version-not-bumped",
        "text": "a breaking change was detected but the version is still `1.0.0-SNAPSHOT`",
        "level": 1, "section": "info",
    },
]
UNCHANGED = []
# A warning is a change oasdiff cannot judge, such as a new enum value in a response: compatible
# for the app, which reads values it does not know as unknown (doc/releasing.md).
NEW_ENUM_VALUE = [{
    "id": "response-property-enum-value-added",
    "text": "added the new `ARCHIVED` enum value to the `state` response property",
    "level": 2, "operation": "GET", "path": "/api/tasks", "section": "paths",
}]


class LatestReleaseTest(unittest.TestCase):

    def test_the_highest_version_wins_by_number_not_by_text(self):
        self.assertEqual(release.latest_release(["v0.9.0", "v0.17.0", "v0.10.2"]), (0, 17, 0))

    def test_pre_releases_and_other_tags_are_ignored(self):
        tags = ["v1.2.0", "v1.3.0-rc.1", "v2.0.0-beta", "deploy-test", "1.4.0", "v1.2"]
        self.assertEqual(release.latest_release(tags), (1, 2, 0))

    def test_no_release_at_all_is_none(self):
        self.assertIsNone(release.latest_release(["deploy-test", "v1.0.0-rc.1"]))


class AfterOneTest(unittest.TestCase):
    """From 1.0.0 the API decides (doc/releasing.md)."""

    def test_a_breaking_change_gives_a_major(self):
        self.assertEqual(release.decide("auto", (1, 4, 2), REMOVED).version, "2.0.0")

    def test_an_addition_gives_a_minor(self):
        self.assertEqual(release.decide("auto", (1, 4, 2), ADDED).version, "1.5.0")

    def test_an_unchanged_api_gives_a_patch(self):
        self.assertEqual(release.decide("auto", (1, 4, 2), UNCHANGED).version, "1.4.3")

    def test_a_warning_alone_is_compatible_and_gives_a_minor(self):
        self.assertEqual(release.decide("auto", (1, 4, 2), NEW_ENUM_VALUE).version, "1.5.0")

    def test_the_documents_own_version_is_not_a_change_of_the_api(self):
        not_bumped = [change for change in REMOVED if change["id"] == "api-version-not-bumped"]
        self.assertEqual(release.decide("auto", (1, 4, 2), not_bumped).version, "1.4.3")

    def test_a_larger_step_than_the_api_needs_may_be_asked_for(self):
        self.assertEqual(release.decide("minor", (1, 4, 2), UNCHANGED).version, "1.5.0")
        self.assertEqual(release.decide("major", (1, 4, 2), ADDED).version, "2.0.0")

    def test_a_smaller_step_than_the_api_needs_is_refused(self):
        refused = release.decide("minor", (1, 4, 2), REMOVED)
        self.assertIsNone(refused.version)
        self.assertIn("major", refused.summary)
        self.assertIsNone(release.decide("patch", (1, 4, 2), ADDED).version)


class MajorPrerequisitesTest(unittest.TestCase):
    """A break of the API is released only with the two changes it needs (doc/releasing.md)."""

    def test_a_breaking_change_without_them_is_refused(self):
        refused = release.decide("auto", (1, 4, 2), REMOVED, missing=["oldest", "minimum"])
        self.assertIsNone(refused.version)
        self.assertIn("oldest", refused.summary)
        self.assertIn("minimum", refused.summary)

    def test_a_breaking_change_with_them_is_a_major(self):
        self.assertEqual(release.decide("auto", (1, 4, 2), REMOVED, missing=[]).version, "2.0.0")

    def test_a_major_asked_for_without_a_break_needs_neither(self):
        decided = release.decide("major", (1, 4, 2), ADDED, missing=["oldest", "minimum"])
        self.assertEqual(decided.version, "2.0.0")

    def test_under_0_x_they_are_not_asked_for(self):
        decided = release.decide("auto", (0, 17, 0), REMOVED, missing=["oldest", "minimum"])
        self.assertEqual(decided.version, "0.18.0")


class MissingPrerequisitesTest(unittest.TestCase):
    """Which of the two changes a major needs have not been made since the newest release."""

    VERSION_GO = """package api

// a comment
const minimumAppVersion = "%s"
"""
    OLDEST = "# The oldest release whose API every newer backend still serves.\n%s\n"

    def files(self, oldest, minimum):
        return {release.OLDEST_SUPPORTED: self.OLDEST % oldest,
                release.MINIMUM_APP_VERSION_FILE: self.VERSION_GO % minimum}

    def missing(self, then, now):
        return release.missing_prerequisites(lambda ref, path: (then if ref == "v1.4.2" else now)[path],
                                             "v1.4.2")

    def test_both_changed_leaves_nothing_missing(self):
        self.assertEqual(self.missing(self.files("v1.0.0", "1.0.0"), self.files("v1.4.0", "1.4.0")), [])

    def test_neither_changed_leaves_both_missing(self):
        missing = self.missing(self.files("v1.0.0", "1.0.0"), self.files("v1.0.0", "1.0.0"))
        self.assertEqual(len(missing), 2)
        self.assertIn(release.OLDEST_SUPPORTED, missing[0])
        self.assertIn("minimumAppVersion", missing[1])

    def test_a_file_the_release_did_not_have_yet_counts_as_changed(self):
        then = {release.OLDEST_SUPPORTED: "", release.MINIMUM_APP_VERSION_FILE: ""}
        self.assertEqual(self.missing(then, self.files("v1.0.0", "1.0.0")), [])

    def test_only_the_values_count_not_the_comments_around_them(self):
        then = self.files("v1.0.0", "1.0.0")
        now = {path: "# reworded\n" + text for path, text in self.files("v1.0.0", "1.4.0").items()}
        self.assertEqual(len(self.missing(then, now)), 1)


class BeforeOneTest(unittest.TestCase):
    """Under 0.x `auto` gives a minor, and 1.0.0 is released by hand (#297)."""

    def test_auto_gives_a_minor_whatever_the_api_did(self):
        for changes in (REMOVED, ADDED, UNCHANGED):
            self.assertEqual(release.decide("auto", (0, 17, 0), changes).version, "0.18.0")

    def test_a_patch_may_be_asked_for(self):
        self.assertEqual(release.decide("patch", (0, 17, 0), ADDED).version, "0.17.1")

    def test_a_major_is_refused_because_1_0_0_is_released_by_hand(self):
        refused = release.decide("major", (0, 17, 0), UNCHANGED)
        self.assertIsNone(refused.version)
        self.assertIn("1.0.0", refused.summary)
        self.assertIn("doc/releasing.md", refused.summary)


class SummaryTest(unittest.TestCase):

    def test_it_states_the_version_the_step_and_oasdiffs_reasons(self):
        summary = release.decide("auto", (1, 4, 2), ADDED).summary
        self.assertIn("1.5.0", summary)
        self.assertIn("minor", summary)
        self.assertIn("v1.4.2", summary)
        self.assertIn("added the required property `minimumAppVersion`", summary)
        self.assertIn("GET /api/version", summary)

    def test_an_unchanged_api_says_so(self):
        self.assertIn("No change to the API", release.decide("auto", (1, 4, 2), UNCHANGED).summary)

    def test_a_major_points_to_the_steps_its_pull_request_needed(self):
        summary = release.decide("auto", (1, 4, 2), REMOVED).summary
        self.assertIn("doc/api/oldest-supported-release", summary)
        self.assertIn("minimumAppVersion", summary)

    def test_a_step_asked_for_under_0_x_is_not_called_the_rule(self):
        summary = release.decide("patch", (0, 17, 0), ADDED).summary
        self.assertIn("A **patch** was asked for", summary)
        self.assertNotIn("a release is a **patch**", summary)

    def test_under_0_x_it_still_reports_what_the_api_did(self):
        summary = release.decide("auto", (0, 17, 0), REMOVED).summary
        self.assertIn("removed the required property `minimumAppVersion`", summary)
        self.assertIn("0.x", summary)


class ReasonTest(unittest.TestCase):
    """The tag's message carries why the step was taken (#333), in plain words on one line."""

    def test_the_apis_decision_is_the_reason(self):
        self.assertEqual("The API decides: a minor.", release.decide("auto", (1, 4, 2), ADDED).reason)

    def test_a_step_asked_for_says_so_and_what_the_api_needed(self):
        reason = release.decide("major", (1, 4, 2), UNCHANGED).reason
        self.assertEqual("A major was asked for; the API alone would have needed a patch.", reason)

    def test_it_has_no_markdown_and_no_line_break(self):
        for bump, latest in (("auto", (1, 4, 2)), ("patch", (0, 17, 0)), ("auto", (0, 17, 0))):
            reason = release.decide(bump, latest, ADDED).reason
            self.assertNotIn("*", reason, reason)
            self.assertNotIn("\n", reason, reason)

    def test_a_refusal_has_none(self):
        self.assertEqual("", release.decide("patch", (1, 4, 2), REMOVED).reason)


class UnreadableTest(unittest.TestCase):
    """What a newer oasdiff could change in its changelog, which only a release would read (#775)."""

    def test_oasdiffs_own_output_is_readable(self):
        for changes in (ADDED, REMOVED, UNCHANGED, NEW_ENUM_VALUE):
            with self.subTest(changes):
                self.assertEqual(release.unreadable(changes), [])

    def test_a_change_without_its_id_level_or_text_is_not(self):
        for field in ("id", "level", "text"):
            with self.subTest(field):
                change = {key: value for key, value in ADDED[0].items() if key != field}
                problems = release.unreadable([change])
                self.assertEqual(len(problems), 1, problems)
                self.assertIn(f"`{field}`", problems[0])

    def test_a_level_but_1_2_or_3_is_not(self):
        for level in ("error", 4, 0, None, True):
            with self.subTest(level):
                self.assertNotEqual(release.unreadable([{**ADDED[0], "level": level}]), [])

    def test_an_operation_or_path_that_is_no_text_is_not(self):
        for field in ("operation", "path"):
            with self.subTest(field):
                self.assertNotEqual(release.unreadable([{**ADDED[0], field: ["GET"]}]), [])

    def test_an_operation_or_path_set_to_null_is(self):
        for field in ("operation", "path"):
            with self.subTest(field):
                self.assertEqual(release.unreadable([{**ADDED[0], field: None}]), [])

    def test_anything_but_a_list_of_changes_is_not(self):
        for changes in ({"changes": ADDED}, "GET /api/version", [["id", "level"]]):
            with self.subTest(changes):
                self.assertNotEqual(release.unreadable(changes), [])


class CheckTest(unittest.TestCase):
    """`check`, which contract-ci.yml runs on every pull request with oasdiff's changelog (#775)."""

    def run_main(self, *argv, changes):
        with tempfile.TemporaryDirectory() as directory:
            path = pathlib.Path(directory) / "changes.json"
            path.write_text(changes if isinstance(changes, str) else json.dumps(changes))
            summary = pathlib.Path(directory) / "summary.md"
            # No prerequisite made, so that a break of the API is refused, whatever git holds.
            with mock.patch.dict(os.environ, {"GITHUB_STEP_SUMMARY": str(summary)}), \
                    mock.patch.object(release, "_git_show", lambda ref, path: ""), \
                    contextlib.redirect_stdout(io.StringIO()), \
                    contextlib.redirect_stderr(io.StringIO()) as errors:
                code = release.main([*argv, "--latest", "v1.9.1", "--changes", str(path)])
            return code, summary.read_text() if summary.exists() else "", errors.getvalue()

    def test_readable_changes_pass_and_say_what_a_release_now_would_be(self):
        code, summary, _ = self.run_main("check", changes=ADDED)
        self.assertEqual(code, 0)
        self.assertIn("1.10.0", summary)

    def test_a_release_that_would_be_refused_passes_too(self):
        code, summary, _ = self.run_main("check", changes=REMOVED)
        self.assertEqual(code, 0)
        self.assertIn("No release", summary)

    def test_unreadable_changes_fail_and_say_what_is_wrong(self):
        code, _, errors = self.run_main("check", changes=[{"id": "x", "text": "y"}])
        self.assertEqual(code, 1)
        self.assertIn("`level`", errors)

    def test_null_is_no_change(self):
        code, summary, _ = self.run_main("check", changes=None)
        self.assertEqual(code, 0)
        self.assertIn("1.9.2", summary)

    def test_output_that_is_no_json_fails_with_an_error_not_a_traceback(self):
        code, _, errors = self.run_main("check", changes="Deprecated flag\n[]")
        self.assertEqual(code, 1)
        self.assertIn("::error::", errors)
        self.assertIn("no JSON", errors)

    def test_decide_fails_on_them_too_rather_than_deciding(self):
        code, summary, errors = self.run_main(
            "decide", "--bump", "auto", changes=[{"id": "x", "text": "y"}])
        self.assertEqual(code, 1)
        self.assertIn("`level`", errors)
        self.assertEqual(summary, "")


class ContractCiChecksTheChangelogTest(unittest.TestCase):
    """contract-ci.yml runs the release's changelog through `check` (#775)."""

    workflows = pathlib.Path(__file__).parents[1] / "workflows"

    @staticmethod
    def changelog_commands(workflow):
        # The command up to its output file, its line breaks and continuations aside.
        commands = re.findall(r"oasdiff changelog .+?changes\.json", workflow, re.DOTALL)
        return [" ".join(command.replace("\\\n", " ").split()) for command in commands]

    def test_it_runs_check_and_runs_when_the_script_changes(self):
        workflow = (self.workflows / "contract-ci.yml").read_text()
        self.assertIn("release-version.py check", workflow)
        # Under both push and pull_request.
        listed = re.findall(r"^\s*-\s*['\"]?\.github/scripts/release-version\.py['\"]?\s*$",
                            workflow, re.MULTILINE)
        self.assertEqual(len(listed), 2, listed)

    def test_its_changelog_is_the_one_the_release_reads(self):
        contract = self.changelog_commands((self.workflows / "contract-ci.yml").read_text())
        release_cut = self.changelog_commands((self.workflows / "cut-release.yml").read_text())
        self.assertEqual(len(release_cut), 1, release_cut)
        self.assertEqual(contract, release_cut)


class SameOasdiffTest(unittest.TestCase):
    """The release decides with the oasdiff contract-ci.yml gates with (#297, #559)."""

    def test_both_workflows_install_the_one_pinned_oasdiff(self):
        # One pin, in the script both run, which installs oasdiff from its GitHub release; neither
        # runs it any other way, such as docker.io's image, whose pull limit fails a run (#770).
        scripts = pathlib.Path(__file__).parent
        install = (scripts / "install-oasdiff.sh").read_text()
        # As .github/renovate.json's manager reads it, so that the two cannot disagree.
        pins = re.findall(r"OASDIFF_VERSION=(\S+)", install)
        self.assertEqual(len(pins), 1, pins)
        for name in ("contract-ci.yml", "cut-release.yml"):
            with self.subTest(name):
                workflow = (scripts.parent / "workflows" / name).read_text()
                self.assertIn("run: .github/scripts/install-oasdiff.sh", workflow)
                self.assertNotRegex(workflow, r"docker://\S*oasdiff")

    def test_both_workflows_use_the_contracts_levels(self):
        # A check whose level the contract sets (#632) must weigh the same in the gate and in the
        # release's version, or a change contract-ci.yml let through would make the next one a
        # major.
        workflows = pathlib.Path(__file__).parents[1] / "workflows"
        for name in ("contract-ci.yml", "cut-release.yml"):
            with self.subTest(name):
                self.assertIn("--severity-levels doc/api/oasdiff-levels", (workflows / name).read_text())


if __name__ == "__main__":
    unittest.main()


class TheRealMinimumAppVersionTest(unittest.TestCase):
    """The Go backend's file still holds the constant in the shape the script reads (#559).

    The prerequisite compares what the pattern finds at the newest release and at HEAD; a line
    that stopped matching -- moved into a const block, given a trailing comment -- would find
    nothing at HEAD, differ from the release, and pass a major that never raised the version.
    """

    def test_the_constant_is_found_exactly_once(self):
        text = (pathlib.Path(__file__).parents[2] / release.MINIMUM_APP_VERSION_FILE).read_text()
        self.assertEqual(len(release.MINIMUM_APP_VERSION.findall(text)), 1)
