#!/usr/bin/env python3
"""
Fails when the workflows' table in doc/testing/continuous-integration.md and the workflows
themselves disagree, or a workflow's name leaves the naming theme (#806).

Run it from anywhere:

    python3 .github/scripts/check-workflow-table.py

GitHub has no description field for a workflow: the Actions tab shows its name and nothing else.
The table is where each one says what it does, so it has to name every workflow, under the name
the Actions tab shows. Before #806 it covered 9 of 19, and no one had noticed.

The names start with a prefix for their stage, so the Actions tab sorts them together: CI for the
checks on pull requests, Release, Deploy for the deploys by hand, Live for the running
environments, Pages, and Tool for helpers. A new workflow that starts with none of them fails here
rather than sorting in among them unannounced.
"""

import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent.parent
WORKFLOWS = ROOT / ".github" / "workflows"
DOC = ROOT / "doc" / "testing" / "continuous-integration.md"
PREFIXES = ("CI:", "Release:", "Deploy:", "Live:", "Pages:", "Tool:")
# The table's header, which tells it from the caches' table further down.
HEADER = re.compile(r"^\|\s*Workflow\s*\|\s*File\s*\|")
ROW = re.compile(r"^\|\s*(?P<name>[^|]+?)\s*\|\s*`(?P<file>[^`|]+\.ya?ml)`\s*\|")


def workflow_name(text: str):
    """The workflow's own name: the first top-level `name:`, without its quotes; None if none."""
    found = re.search(r"^name:\s*(.+?)\s*$", text, re.M)
    if not found:
        return None
    return found.group(1).strip("\"'")


def workflows() -> dict:
    """Each workflow file's name, by its file name."""
    return {path.name: workflow_name(path.read_text())
            for path in sorted(WORKFLOWS.glob("*.y*ml"))}


def table_rows(markdown: str) -> dict:
    """The name in each row of the workflows' table, by the file the row names."""
    rows = {}
    inside = False
    for line in markdown.splitlines():
        if HEADER.match(line):
            inside = True
            continue
        if inside:
            if not line.startswith("|"):
                break
            row = ROW.match(line)
            if row:
                rows[row.group("file")] = row.group("name")
    return rows


def problems(names: dict, rows: dict) -> list:
    """What is wrong, one line each, in file order."""
    found = []
    for file in sorted(set(names) | set(rows)):
        if file not in names:
            found.append(f"{file} is in the table, but there is no such workflow")
            continue
        name = names[file]
        if name is None:
            found.append(f"{file} has no name, so the Actions tab shows its path")
            continue
        if not name.startswith(PREFIXES):
            found.append(f"{file}'s name '{name}' does not start with one of: {', '.join(PREFIXES)}")
        if file not in rows:
            found.append(f"{file} ({name}) is missing from the table")
        elif rows[file] != name:
            found.append(f"{file} is called '{name}', but '{rows[file]}' in the table")
    return found


def main() -> int:
    found = problems(workflows(), table_rows(DOC.read_text()))
    if found:
        print(f"The workflows and the table in {DOC.relative_to(ROOT)} disagree:", file=sys.stderr)
        for line in found:
            print(f"  {line}", file=sys.stderr)
        return 1
    print("Every workflow is in the table, under its own name, and in the naming theme.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
