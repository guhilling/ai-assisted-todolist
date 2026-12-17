"""
Pins down how check-workflow-table.py holds the workflows' table in
doc/testing/continuous-integration.md to the workflows themselves (#806): every workflow in it,
under the name the Actions tab shows, and every name in the naming theme.

Run with:  python3 -m unittest discover -s .github/scripts -p 'test_*.py'
"""

import importlib.util
import pathlib
import unittest

_spec = importlib.util.spec_from_file_location(
    "check_workflow_table", pathlib.Path(__file__).with_name("check-workflow-table.py"))
check = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(check)

TABLE = """
# Continuous integration

| Workflow | File | What it does |
| --- | --- | --- |
| CI: Website | `frontend-ci.yml` | install, lint, build |
| Release: Cut a new version (start here) | `cut-release.yml` | by hand: picks the version |

## Caches

| Cache | Key | Saved by, on `main` |
| --- | --- | --- |
| npm | `npm-…` | `frontend-ci.yml` |
"""


class WorkflowName(unittest.TestCase):

    def test_is_the_first_name_in_the_file(self):
        text = 'name: "CI: Website"\n\non:\n  push:\n\njobs:\n  build:\n    name: Build\n'
        self.assertEqual("CI: Website", check.workflow_name(text))

    def test_may_be_unquoted_or_single_quoted(self):
        self.assertEqual("Release", check.workflow_name("name: Release\n"))
        self.assertEqual("Tool: Store", check.workflow_name("name: 'Tool: Store'\n"))

    def test_none_when_the_file_has_none(self):
        self.assertIsNone(check.workflow_name("on:\n  push:\n"))


class TableRows(unittest.TestCase):

    def test_are_the_file_and_name_of_each_row_of_the_workflows_table(self):
        self.assertEqual(
            {"frontend-ci.yml": "CI: Website",
             "cut-release.yml": "Release: Cut a new version (start here)"},
            check.table_rows(TABLE))

    def test_a_document_without_the_table_has_none(self):
        self.assertEqual({}, check.table_rows("# Continuous integration\n\nNothing here.\n"))


class Problems(unittest.TestCase):

    def test_none_when_table_and_workflows_agree(self):
        rows = {"frontend-ci.yml": "CI: Website"}
        self.assertEqual([], check.problems(dict(rows), rows))

    def test_a_workflow_missing_from_the_table(self):
        self.assertEqual(
            ["qa-traffic.yml (Live: Hourly traffic on qa) is missing from the table"],
            check.problems({"qa-traffic.yml": "Live: Hourly traffic on qa"}, {}))

    def test_a_row_whose_workflow_is_gone(self):
        self.assertEqual(
            ["shots.yml is in the table, but there is no such workflow"],
            check.problems({}, {"shots.yml": "Tool: Store screenshots"}))

    def test_a_row_under_another_name_than_the_workflows(self):
        self.assertEqual(
            ["frontend-ci.yml is called 'CI: Website', but 'Frontend CI' in the table"],
            check.problems({"frontend-ci.yml": "CI: Website"}, {"frontend-ci.yml": "Frontend CI"}))

    def test_a_name_outside_the_theme(self):
        self.assertEqual(
            ["docs-ci.yml's name 'Consistency' does not start with one of: "
             "CI:, Release:, Deploy:, Live:, Pages:, Tool:"],
            check.problems({"docs-ci.yml": "Consistency"}, {"docs-ci.yml": "Consistency"}))

    def test_a_workflow_without_a_name(self):
        self.assertEqual(
            ["x.yml has no name, so the Actions tab shows its path"],
            check.problems({"x.yml": None}, {}))


if __name__ == "__main__":
    unittest.main()
