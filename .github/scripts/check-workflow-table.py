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
checks (on pull requests, and SonarCloud's after the merge), Release, Deploy for the deploys by
hand, Live for the running environments, Pages, and Tool for helpers. A new workflow that starts
with none of them fails here rather than sorting in among them unannounced.

A name is also what code matches a workflow by: pages.yml's `workflow_run` list, and a
`github.workflow == '…'` comparison. A rename breaks both without a word -- GitHub ignores a
`workflow_run` name that matches nothing, and the comparison is simply false, as live-tests.yml's
`IN_RELEASE` was in #806's first draft. So every name matched on has to be a workflow's.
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


def _scalar(value: str) -> str:
    """A YAML scalar as written on one line: quoted, or plain up to a comment."""
    value = value.strip()
    if value[:1] in ("'", '"'):
        return value[1:value.index(value[0], 1)]
    return re.sub(r"\s+#.*$", "", value).strip()


def workflow_name(text: str):
    """The workflow's own name, the first top-level `name:`; None if it has none. Raises
    ValueError for a plain one with ': ' in it, which YAML refuses and GitHub with it."""
    found = re.search(r"^name:[ \t]*(.+?)[ \t]*$", text, re.M)
    if not found:
        return None
    name = _scalar(found.group(1))
    if found.group(1)[:1] not in ("'", '"') and ": " in name:
        raise ValueError("an unquoted name with ': ' in it is no valid YAML; quote it")
    return name


def _name_or_error(text: str):
    try:
        return workflow_name(text)
    except ValueError as error:
        return error


def workflows() -> dict:
    """Each workflow file's name, by its file name; a ValueError for one YAML refuses."""
    return {path.name: _name_or_error(path.read_text())
            for path in sorted(WORKFLOWS.glob("*.y*ml"))}


def names_matched_on(text: str) -> list:
    """The workflow names a workflow file matches on: its `workflow_run` list, inline or as a
    block, and every `github.workflow == '…'`."""
    names = []
    trigger = re.search(r"^\s*workflow_run:\s*\n(?P<body>(?:\s{4,}.*\n?)*)", text, re.M)
    if trigger:
        listed = re.search(r"workflows:[ \t]*\[(.*?)\]", trigger.group("body"))
        if listed:
            # Each item quoted or plain; a quoted one may hold a comma.
            names += [_scalar(item) for item in
                      re.findall(r'"[^"]*"|\'[^\']*\'|[^,\s][^,]*', listed.group(1))]
        else:
            # The items, with comments among them, up to the next key.
            block = re.search(r"workflows:[ \t]*\n((?:[ \t]+(?:-|#).*\n?)*)",
                              trigger.group("body"))
            if block:
                names += [_scalar(line.strip()[1:]) for line in block.group(1).splitlines()
                          if line.strip().startswith("-")]
    names += re.findall(r"github\.workflow\s*==\s*'([^']*)'", text)
    return names


def unknown_names(names: dict, matched: dict) -> list:
    """A line for each name matched on, by file, that no workflow has."""
    known = set(names.values())
    return [f"{file} matches on '{name}', which no workflow is called"
            for file, found in sorted(matched.items()) for name in found if name not in known]


def table_rows(markdown: str) -> list:
    """The file and name of each row of the workflows' table, in order."""
    rows = []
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
                rows.append((row.group("file"), row.group("name")))
    return rows


def problems(names: dict, rows: list) -> list:
    """What is wrong, one line each, in file order."""
    found = []
    counts = {}
    for file, _ in rows:
        counts[file] = counts.get(file, 0) + 1
    rows = dict(rows)
    for file in sorted(set(names) | set(rows)):
        if file not in names:
            found.append(f"{file} is in the table, but there is no such workflow")
            continue
        name = names[file]
        if isinstance(name, ValueError):
            found.append(f"{file}: {name}")
            continue
        if counts.get(file, 0) > 1:
            found.append(f"{file} is in the table {counts[file]} times")
        if name is None:
            found.append(f"{file} has no name, so the Actions tab shows its path")
            continue
        if not name.startswith(PREFIXES):
            found.append(
                f"{file}'s name '{name}' does not start with one of: {', '.join(PREFIXES)}")
        if file not in rows:
            found.append(f"{file} ({name}) is missing from the table")
        elif rows[file] != name:
            found.append(f"{file} is called '{name}', but '{rows[file]}' in the table")
    return found


def main() -> int:
    names = workflows()
    matched = {path.name: names_matched_on(path.read_text())
               for path in sorted(WORKFLOWS.glob("*.y*ml"))}
    found = problems(names, table_rows(DOC.read_text())) + unknown_names(names, matched)
    if found:
        print(f"The workflows, their table in {DOC.relative_to(ROOT)} and the names matched on "
              "disagree:", file=sys.stderr)
        for line in found:
            print(f"  {line}", file=sys.stderr)
        return 1
    print("Every workflow is in the table, under its own name, and in the naming theme; every "
          "name matched on is a workflow's.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
