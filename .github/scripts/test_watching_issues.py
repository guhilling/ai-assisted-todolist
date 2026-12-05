"""
Pins down .claude/hooks/watching-issues.py (#558): at a session's start it tells the session which
open issues labelled `watching` are due, from the date in their newest "Watching until" line, so
that a date is kept by any later session rather than by a timer that dies with its own.

Nothing here reaches GitHub: the GitHub CLI's call is replaced.

Run with:  python3 -m unittest discover -s .github/scripts -p 'test_*.py'
"""

import contextlib
import datetime
import importlib.util
import io
import json
import pathlib
import subprocess
import unittest
from unittest import mock

ROOT = pathlib.Path(__file__).resolve().parents[2]
_spec = importlib.util.spec_from_file_location(
    "watching_issues", ROOT / ".claude" / "hooks" / "watching-issues.py")
hook = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(hook)

TODAY = datetime.date(2026, 12, 14)


def issue(number, title, body="", comments=()):
    return {"number": number, "title": title, "body": body,
            "comments": [{"body": text} for text in comments]}


class UntilTest(unittest.TestCase):

    def test_the_date_of_a_comment(self):
        found = hook.until(issue(558, "Costs", comments=["**Watching until 2026-12-14**: the review."]))
        self.assertEqual(found, datetime.date(2026, 12, 14))

    def test_the_newest_comment_wins(self):
        found = hook.until(issue(699, "Share flows", comments=[
            "Watching until 2026-12-25.", "Failed again.\nWatching until 2027-01-15"]))
        self.assertEqual(found, datetime.date(2027, 1, 15))

    def test_the_body_when_no_comment_has_one(self):
        found = hook.until(issue(1, "A", body="Watching until 2026-12-20", comments=["Nothing."]))
        self.assertEqual(found, datetime.date(2026, 12, 20))

    def test_none_without_the_line(self):
        self.assertIsNone(hook.until(issue(1, "A", body="until **2026-12-25**")))

    def test_none_for_a_date_that_is_none(self):
        self.assertIsNone(hook.until(issue(1, "A", body="Watching until 2026-13-45")))

    def test_a_mention_in_a_sentence_does_not_count(self):
        found = hook.until(issue(558, "Costs", comments=[
            "Watching until 2026-12-14",
            "The old Watching until 2026-12-14 no longer applies; it is extended."]))
        self.assertEqual(found, datetime.date(2026, 12, 14))
        self.assertIsNone(hook.until(issue(1, "A", body="the old Watching until 2026-12-14 is gone")))

    def test_a_quoted_line_does_not_count(self):
        found = hook.until(issue(558, "Costs", comments=[
            "Watching until 2026-12-28", "> Watching until 2026-12-14\n\nAs said above."]))
        self.assertEqual(found, datetime.date(2026, 12, 28))

    def test_the_last_line_of_a_comment_wins(self):
        found = hook.until(issue(558, "Costs", comments=[
            "Was:\nWatching until 2026-12-14\nNow:\nWatching until 2026-12-28"]))
        self.assertEqual(found, datetime.date(2026, 12, 28))

    def test_an_invalid_date_falls_back_to_the_one_before(self):
        found = hook.until(issue(558, "Costs", comments=[
            "Watching until 2026-12-14", "Watching until 2026-12-32"]))
        self.assertEqual(found, datetime.date(2026, 12, 14))

    def test_a_date_on_the_next_line_does_not_count(self):
        found = hook.until(issue(558, "Costs", comments=[
            "Watching until 2026-12-28", "Watching until\n> 2026-12-14"]))
        self.assertEqual(found, datetime.date(2026, 12, 28))

    def test_a_date_with_a_digit_too_many_falls_back(self):
        found = hook.until(issue(558, "Costs", comments=[
            "Watching until 2026-12-14", "Watching until 2026-12-280"]))
        self.assertEqual(found, datetime.date(2026, 12, 14))

    def test_emphasis_and_a_colon_count(self):
        found = hook.until(issue(1, "A", comments=["**Watching until:** _2027-01-10_."]))
        self.assertEqual(found, datetime.date(2027, 1, 10))

    def test_lower_case_counts(self):
        found = hook.until(issue(1, "A", comments=["watching until 2027-01-10"]))
        self.assertEqual(found, datetime.date(2027, 1, 10))


class ReportTest(unittest.TestCase):

    def test_nothing_without_watching_issues(self):
        self.assertEqual(hook.report([], TODAY), "")

    def test_a_due_issue_is_named_with_what_to_do(self):
        text = hook.report([issue(558, "Costs", comments=["Watching until 2026-12-14"])], TODAY)
        self.assertIn("#558", text)
        self.assertIn("due", text)
        self.assertIn("CLAUDE.md", text)

    def test_one_not_due_yet_is_only_listed(self):
        text = hook.report([issue(699, "Share flows", comments=["Watching until 2026-12-25"])], TODAY)
        self.assertIn("#699", text)
        self.assertIn("2026-12-25", text)
        self.assertNotIn("due", text.split("#699")[1].split("\n")[0])

    def test_fifty_issues_say_that_there_may_be_more(self):
        many = [issue(n, f"Issue {n}", comments=["Watching until 2027-01-10"]) for n in range(1, 51)]
        self.assertIn("more", hook.report(many, TODAY).splitlines()[-1])
        self.assertNotIn("more", hook.report(many[:49], TODAY))

    def test_one_without_a_date_is_named_as_such(self):
        text = hook.report([issue(7, "Old", comments=["no date here"])], TODAY)
        self.assertIn("#7", text)
        self.assertIn("no date", text)


class MainTest(unittest.TestCase):

    def run_hook(self, run):
        out = io.StringIO()
        with mock.patch.object(hook.subprocess, "run", run), contextlib.redirect_stdout(out):
            self.assertEqual(hook.main(TODAY), 0)
        return out.getvalue()

    def test_the_issues_come_from_the_github_cli(self):
        listed = [issue(558, "Costs", comments=["Watching until 2026-12-14"])]
        run = mock.MagicMock(return_value=subprocess.CompletedProcess(
            [], 0, stdout=json.dumps(listed), stderr=""))
        self.assertIn("#558", self.run_hook(run))
        command = run.call_args.args[0]
        self.assertEqual(command[:3], ["gh", "issue", "list"])
        self.assertIn("watching", command)

    def test_the_github_cli_finds_the_repository_itself(self):
        run = mock.MagicMock(return_value=subprocess.CompletedProcess([], 0, stdout="[]", stderr=""))
        self.run_hook(run)
        self.assertNotIn("--repo", run.call_args.args[0])
        self.assertEqual(pathlib.Path(run.call_args.kwargs["cwd"]), ROOT)

    def test_an_answer_that_is_no_json_is_a_warning(self):
        run = mock.MagicMock(return_value=subprocess.CompletedProcess(
            [], 0, stdout="not json", stderr=""))
        output = self.run_hook(run)
        self.assertIn("could not", output)
        self.assertEqual(len(output.strip().splitlines()), 1)

    def test_no_github_cli_says_nothing(self):
        self.assertEqual(self.run_hook(mock.MagicMock(side_effect=FileNotFoundError("gh"))), "")

    def test_a_failed_call_is_one_line_of_warning(self):
        run = mock.MagicMock(return_value=subprocess.CompletedProcess(
            [], 1, stdout="", stderr="HTTP 401"))
        output = self.run_hook(run)
        self.assertIn("could not", output)
        self.assertEqual(len(output.strip().splitlines()), 1)

    def test_a_call_that_hangs_is_a_warning_too(self):
        run = mock.MagicMock(side_effect=subprocess.TimeoutExpired("gh", 20))
        self.assertIn("could not", self.run_hook(run))


if __name__ == "__main__":
    unittest.main()
