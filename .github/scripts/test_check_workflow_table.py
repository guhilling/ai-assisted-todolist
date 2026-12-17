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

    def test_leaves_out_a_comment_after_it(self):
        self.assertEqual("CI: Website",
                         check.workflow_name('name: "CI: Website"  # the frontend\n'))
        self.assertEqual("Release", check.workflow_name("name: Release # by tag\n"))

    def test_refuses_a_colon_and_space_unquoted_which_yaml_does_not_allow(self):
        with self.assertRaises(ValueError):
            check.workflow_name("name: CI: Website\n")


class TableRows(unittest.TestCase):

    def test_are_the_file_and_name_of_each_row_of_the_workflows_table(self):
        self.assertEqual(
            [("frontend-ci.yml", "CI: Website"),
             ("cut-release.yml", "Release: Cut a new version (start here)")],
            check.table_rows(TABLE))

    def test_a_document_without_the_table_has_none(self):
        self.assertEqual([], check.table_rows("# Continuous integration\n\nNothing here.\n"))


class Problems(unittest.TestCase):

    def test_none_when_table_and_workflows_agree(self):
        self.assertEqual([], check.problems({"frontend-ci.yml": "CI: Website"},
                                            [("frontend-ci.yml", "CI: Website")]))

    def test_a_workflow_missing_from_the_table(self):
        self.assertEqual(
            ["qa-traffic.yml (Live: Hourly traffic on qa) is missing from the table"],
            check.problems({"qa-traffic.yml": "Live: Hourly traffic on qa"}, []))

    def test_a_row_whose_workflow_is_gone(self):
        self.assertEqual(
            ["shots.yml is in the table, but there is no such workflow"],
            check.problems({}, [("shots.yml", "Tool: Store screenshots")]))

    def test_a_row_under_another_name_than_the_workflows(self):
        self.assertEqual(
            ["frontend-ci.yml is called 'CI: Website', but 'Frontend CI' in the table"],
            check.problems({"frontend-ci.yml": "CI: Website"},
                           [("frontend-ci.yml", "Frontend CI")]))

    def test_a_name_outside_the_theme(self):
        self.assertEqual(
            ["docs-ci.yml's name 'Consistency' does not start with one of: "
             "CI:, Release:, Deploy:, Live:, Pages:, Tool:"],
            check.problems({"docs-ci.yml": "Consistency"}, [("docs-ci.yml", "Consistency")]))

    def test_a_workflow_without_a_name(self):
        self.assertEqual(
            ["x.yml has no name, so the Actions tab shows its path"],
            check.problems({"x.yml": None}, []))

    def test_a_name_yaml_refuses(self):
        refused = ValueError("an unquoted name with ': ' in it is no valid YAML; quote it")
        self.assertEqual(
            ["x.yml: an unquoted name with ': ' in it is no valid YAML; quote it"],
            check.problems({"x.yml": refused}, []))

    def test_a_workflow_in_the_table_twice(self):
        self.assertEqual(
            ["release.yml is in the table 2 times"],
            check.problems({"release.yml": "Release: Build"},
                           [("release.yml", "Release: Build"), ("release.yml", "Release: Build")]))


class NamesMatchedOn(unittest.TestCase):
    """Code that matches a workflow by its name, which a rename silently breaks: GitHub ignores a
    workflow_run name that matches nothing, and a comparison is simply false (#806)."""

    def test_are_the_workflow_run_names_and_the_compared_ones(self):
        text = """on:
  workflow_run:
    workflows:
      - "Live: Tests on qa or prod"
      - "Deploy: Website"
    types: [completed]
jobs:
  x:
    if: github.workflow == 'Release'
"""
        self.assertEqual(["Live: Tests on qa or prod", "Deploy: Website", "Release"],
                         check.names_matched_on(text))

    def test_reads_a_workflow_run_list_on_one_line(self):
        text = 'on:\n  workflow_run:\n    workflows: [Live tests, "Deploy: Website"]\n'
        self.assertEqual(["Live tests", "Deploy: Website"], check.names_matched_on(text))

    def test_keeps_a_comma_inside_a_quoted_name_in_a_one_line_list(self):
        text = ('on:\n  workflow_run:\n'
                '    workflows: ["Release: Build, publish, deploy to qa", \'Deploy: Website\']\n')
        self.assertEqual(["Release: Build, publish, deploy to qa", "Deploy: Website"],
                         check.names_matched_on(text))

    def test_reads_on_past_a_comment_in_a_block_list(self):
        text = """on:
  workflow_run:
    workflows:
      - "Release: Build, publish, deploy to qa"
      # The website's own deploys.
      - "Deploy: Website"  # by hand, or from a release
    types: [completed]
"""
        self.assertEqual(["Release: Build, publish, deploy to qa", "Deploy: Website"],
                         check.names_matched_on(text))

    def test_a_name_no_workflow_has(self):
        self.assertEqual(
            ["pages.yml matches on 'Release', which no workflow is called"],
            check.unknown_names({"release.yml": "Release: Build"}, {"pages.yml": ["Release"]}))

    def test_none_when_every_name_exists(self):
        self.assertEqual([], check.unknown_names({"release.yml": "Release: Build"},
                                                 {"pages.yml": ["Release: Build"]}))


if __name__ == "__main__":
    unittest.main()
