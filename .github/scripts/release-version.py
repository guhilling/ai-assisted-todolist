#!/usr/bin/env python3
"""
Decides the version of the next release from the API, as doc/releasing.md says it must be (#297).

Run by cut-release.yml, in two steps around oasdiff:

    git tag --list 'v*' | python3 .github/scripts/release-version.py latest
    python3 .github/scripts/release-version.py decide --bump auto --latest v1.4.2 --changes changes.json

`latest` prints the newest release's tag: the highest vX.Y.Z, pre-releases (`-rc.1`) aside.
`decide` reads oasdiff's `changelog --format json` between that release's API and main's, and
from 1.0.0 on lets it decide the step:

- an error, a change an app built for the release cannot cope with  -> major
- any other change: an addition, or a warning such as a new enum value  -> minor
- no change                                                             -> patch

A larger step than that may be asked for, a smaller one is refused. A major for a break of the API
is refused, too, until the two changes it needs have been made since the newest release:
doc/api/oldest-supported-release moved forward and the Go backend's default minimum app version
raised (#297).
Under 0.x `auto` gives a minor, and 1.0.0 is not this script's to give: it is released by hand.

`decide` writes its reasons to GITHUB_STEP_SUMMARY and the version to GITHUB_OUTPUT, both set by
Actions, and to stdout when they are not set; it exits 1 when it refuses.

contract-ci.yml runs `check`, with the same arguments but `--bump`, on every run of its own (#775):

    python3 .github/scripts/release-version.py check --latest v1.4.2 --changes changes.json

It fails only when oasdiff's changelog is not what `decide` reads, as a newer oasdiff could make
it, which otherwise only the next release would find; a release it would refuse passes, and the
summary says what a release cut with the pull request's API would be.
"""

import argparse
import dataclasses
import json
import os
import re
import subprocess
import sys

STEPS = ("patch", "minor", "major")
TAG = re.compile(r"v(\d+)\.(\d+)\.(\d+)")
# oasdiff's levels: 1 information, 2 warning, 3 error -- what contract-ci.yml's `--fail-on ERR`
# fails on.
ERROR = 3
# Says the document's info.version did not change with a breaking change. main's is always
# 1.0.0-SNAPSHOT (doc/releasing.md), so this is no news about the API itself.
NOT_ABOUT_THE_API = {"api-version-not-bumped"}
# Where the two changes a major needs are made (doc/releasing.md).
OLDEST_SUPPORTED = "doc/api/oldest-supported-release"
# The Go backend's default; until #559 the Quarkus backend's taskfest.minimum-app-version in its
# application.properties, kept in step with it.
MINIMUM_APP_VERSION_FILE = "serverless/internal/api/version.go"
MINIMUM_APP_VERSION = re.compile(r'^const minimumAppVersion = ".*"$', re.MULTILINE)


@dataclasses.dataclass
class Decision:
    """The next release's version, or None when the step asked for is refused, and why.

    `reason` is why the step was taken, in plain words on one line, for the tag's message (#333):
    the summary says the same with oasdiff's findings, for the run's page.
    """
    version: str | None
    summary: str
    reason: str = ""


def unreadable(changes):
    """What in oasdiff's changelog `decide` cannot read, described; empty when it reads it all.

    A list of changes, each with an `id`, a `text` and a `level` of 1, 2 or 3, and an `operation`
    and a `path` that are text if set at all: what about_the_api, required_step and _reasons use.
    """
    if not isinstance(changes, list):
        return [f"the changelog is a {type(changes).__name__}, not a list of changes"]
    problems = []
    for number, change in enumerate(changes, start=1):
        if not isinstance(change, dict):
            problems.append(f"change {number} is a {type(change).__name__}, not an object")
            continue
        named = f"change {number} ({change.get('id', 'no id')})"
        for field in ("id", "text"):
            if not isinstance(change.get(field), str):
                problems.append(f"{named} has no text `{field}`")
        # bool is an int to Python, and no level of oasdiff's.
        level = change.get("level")
        if type(level) is not int or level not in (1, 2, ERROR):
            problems.append(f"{named} has no `level` of 1, 2 or 3: {level!r}")
        for field in ("operation", "path"):
            if change.get(field) is not None and not isinstance(change[field], str):
                problems.append(f"{named} has an `{field}` that is no text: {change[field]!r}")
    return problems


def tag(version):
    """The tag of a version given as (major, minor, patch)."""
    return "v" + ".".join(str(part) for part in version)


def about_the_api(changes):
    """oasdiff's changes without those that are not about the API itself."""
    return [change for change in changes if change["id"] not in NOT_ABOUT_THE_API]


def latest_release(tags):
    """The highest final release among the tags, as (major, minor, patch), or None."""
    versions = [tuple(int(part) for part in match.groups())
                for match in (TAG.fullmatch(tag.strip()) for tag in tags) if match]
    return max(versions, default=None)


def required_step(changes):
    """The step the API's changes need, from oasdiff's changelog filtered by about_the_api."""
    if any(change["level"] >= ERROR for change in changes):
        return "major"
    return "minor" if changes else "patch"


def raise_by(version, step):
    major, minor, patch = version
    if step == "major":
        return f"{major + 1}.0.0"
    if step == "minor":
        return f"{major}.{minor + 1}.0"
    return f"{major}.{minor}.{patch + 1}"


def missing_prerequisites(read, latest_tag):
    """The changes a major needs that main has not made since `latest_tag`, described.

    `read(ref, path)` gives a file's text at a ref, empty when the ref has no such file; only the
    values count, not the comments around them.
    """
    def oldest(ref):
        lines = [line.strip() for line in read(ref, OLDEST_SUPPORTED).splitlines()]
        return [line for line in lines if line and not line.startswith("#")]

    def minimum(ref):
        return MINIMUM_APP_VERSION.findall(read(ref, MINIMUM_APP_VERSION_FILE))

    missing = []
    if oldest(latest_tag) == oldest("HEAD"):
        missing.append(f"`{OLDEST_SUPPORTED}` is where it was at {latest_tag}")
    if minimum(latest_tag) == minimum("HEAD"):
        missing.append(f"`minimumAppVersion` in `{MINIMUM_APP_VERSION_FILE}` is what it "
                       f"was at {latest_tag}")
    return missing


def decide(bump, latest, changes, missing=()):
    """The next version after `latest` for the step asked for (`auto` or one of STEPS).

    `missing` is what missing_prerequisites found: a break of the API is not released without
    those changes.
    """
    changes = about_the_api(changes)
    needed = required_step(changes)
    reasons = _reasons(changes, tag(latest))

    if latest[0] == 0:
        if bump == "major":
            return Decision(None, _refusal(
                "1.0.0 is released by hand, together, not by this workflow; under 0.x ask for "
                "`auto`, `minor` or `patch` (doc/releasing.md).", reasons))
        if bump == "auto":
            step = "minor"
            why = "Under 0.x `auto` gives a **minor**: the API decides from 1.0.0 on."
        else:
            step = bump
            why = f"A **{step}** was asked for; under 0.x the API does not decide yet."
        why += f" By the API's rule it would have been a {needed}."
    elif bump == "auto":
        step = needed
        why = f"The API decides: a **{step}**."
    elif STEPS.index(bump) < STEPS.index(needed):
        return Decision(None, _refusal(
            f"A {bump} was asked for, but the API needs a **{needed}** (doc/releasing.md).",
            reasons + (_MAJOR_STEPS if needed == "major" else "")))
    else:
        step = bump
        why = f"A **{step}** was asked for; the API alone would have needed a {needed}."

    if needed == "major" and latest[0] > 0 and missing:
        return Decision(None, _refusal(
            "The API needs a **major**, but its pull request has not made the changes a major "
            "needs:\n\n" + "".join(f"- {item}\n" for item in missing), reasons + _MAJOR_STEPS))

    version = raise_by(latest, step)
    summary = f"## Release {version}\n\n{why}\n\n{reasons}"
    if step == "major" and latest[0] > 0:
        summary += _MAJOR_STEPS
    return Decision(version, summary, why.replace("**", ""))


_MAJOR_STEPS = """
A major also needs, in the pull request that broke the API (doc/releasing.md):

1. `doc/api/oldest-supported-release` moved forward to the oldest release still served;
2. `minimumAppVersion` in `serverless/internal/api/version.go` raised to the first app release
   that copes with the change.
"""


def _reasons(changes, latest_tag):
    if not changes:
        return f"No change to the API since {latest_tag}, by oasdiff.\n"
    names = {1: "information", 2: "warning", ERROR: "error"}
    lines = [f"oasdiff, against {latest_tag}:\n"]
    for change in changes:
        where = " ".join(part for part in (change.get("operation"), change.get("path")) if part)
        lines.append(f"- {names.get(change['level'], change['level'])}: "
                     f"{where + ': ' if where else ''}{change['text']}")
    return "\n".join(lines) + "\n"


def _refusal(why, reasons):
    return f"## No release\n\n{why}\n\n{reasons}"


def _write(variable, text):
    path = os.environ.get(variable)
    if path:
        with open(path, "a", encoding="utf-8") as out:
            out.write(text)
    else:
        print(text)


def _git_show(ref, path):
    """A file's text at a ref, empty when the ref has no such file -- releases before #268 had no
    doc/api/oldest-supported-release."""
    if subprocess.run(["git", "cat-file", "-e", f"{ref}:{path}"], capture_output=True).returncode:
        return ""
    return subprocess.run(["git", "show", f"{ref}:{path}"], check=True, capture_output=True,
                          text=True).stdout


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[1])
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("latest", help="print the newest release's tag, read from stdin")
    decide_command = commands.add_parser("decide", help="decide the next release's version")
    decide_command.add_argument("--bump", choices=("auto",) + STEPS, required=True)
    check_command = commands.add_parser(
        "check", help="check decide reads oasdiff's changelog, and say what it would decide")
    check_command.set_defaults(bump="auto")
    for command in (decide_command, check_command):
        command.add_argument("--latest", required=True, help="the newest release's tag")
        command.add_argument("--changes", required=True, help="oasdiff's changelog as JSON")
    args = parser.parse_args(argv)

    if args.command == "latest":
        latest = latest_release(sys.stdin.read().split())
        if latest is None:
            print("::error::No release tag vX.Y.Z to start from.", file=sys.stderr)
            return 1
        print(tag(latest))
        return 0

    latest = latest_release([args.latest])
    if latest is None:
        print(f"::error::{args.latest} is not a release tag vX.Y.Z.", file=sys.stderr)
        return 1
    with open(args.changes, encoding="utf-8") as file:
        try:
            changes = json.load(file)
            # null counts as no change, as it always has here.
            problems = unreadable([] if changes is None else changes)
        except json.JSONDecodeError as error:
            problems = [f"it is no JSON: {error}"]
    if problems:
        print("::error::oasdiff's changelog is not what release-version.py reads: "
              + "; ".join(problems), file=sys.stderr)
        return 1
    decision = decide(args.bump, latest, changes or [],
                      missing_prerequisites(_git_show, args.latest))
    checking = args.command == "check"
    _write("GITHUB_STEP_SUMMARY",
           ("A release cut with this API, by `auto`, would give:\n\n" if checking else "")
           + decision.summary)
    if checking:
        return 0
    if decision.version is None:
        print("::error::No release: see the run's summary.", file=sys.stderr)
        return 1
    _write("GITHUB_OUTPUT", f"version={decision.version}\nreason={decision.reason}\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
