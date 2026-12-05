#!/usr/bin/env python3
"""
Tells a session at its start which open issues labelled `watching` are due (#558).

An issue is labelled `watching` while nothing can be done on it until a date: a fix being watched,
or work that can only go on from then (CLAUDE.md, *Issues*). The date is a line of its own in the
issue's newest comment that has one, or else its description: `Watching until 2026-12-14`. A timer
set in a session dies with that session; the date on the issue does not, and this SessionStart
hook, whose output becomes part of the context, reads it again in every session that starts later.

It reads the issues with the GitHub CLI. Without it, as in a cloud session that has none, it says
nothing; a call that fails or hangs is one line of warning, so the session goes on.

Run with:  python3 -m unittest discover -s .github/scripts -p 'test_*.py'
"""

import datetime
import json
import re
import subprocess
import sys

REPOSITORY = "guhilling/ai-assisted-todolist"
UNTIL = re.compile(r"Watching until\W*(\d{4}-\d{2}-\d{2})")


def until(issue):
    """The date of the newest `Watching until` line, comments before the description; or None."""
    comments = [comment["body"] for comment in reversed(issue.get("comments") or [])]
    for text in comments + [issue.get("body") or ""]:
        found = UNTIL.search(text)
        if found:
            try:
                return datetime.date.fromisoformat(found.group(1))
            except ValueError:
                return None
    return None


def report(issues, today):
    """What the session is told: the due issues first, with what to do, then the others."""
    due, waiting, undated = [], [], []
    for issue in sorted(issues, key=lambda each: each["number"]):
        date = until(issue)
        line = f"#{issue['number']} {issue['title']}"
        if date is None:
            undated.append(f"- {line}: labelled, but no date (no `Watching until` line)")
        elif date <= today:
            due.append(f"- {line}: due since {date}")
        else:
            waiting.append(f"- {line}: until {date}")
    if not issues:
        return ""
    parts = ["Issues labelled `watching` (#558):"]
    if due:
        parts.append("Due -- take them up as CLAUDE.md's `watching` rule says, telling Gunnar first:")
        parts += due
    if undated:
        parts.append("Without a date -- ask Gunnar for one:")
        parts += undated
    if waiting:
        parts.append("Not due yet:")
        parts += waiting
    return "\n".join(parts)


def main(today=None):
    today = today or datetime.date.today()
    command = ["gh", "issue", "list", "--repo", REPOSITORY, "--state", "open", "--label", "watching",
               "--limit", "50", "--json", "number,title,body,comments"]
    try:
        done = subprocess.run(command, capture_output=True, text=True, timeout=20)
    except FileNotFoundError:
        return 0
    except subprocess.TimeoutExpired:
        print("The issues labelled `watching` could not be read: the GitHub CLI took too long.")
        return 0
    if done.returncode != 0:
        reason = (done.stderr.strip().splitlines() or ["no reason given"])[-1]
        print(f"The issues labelled `watching` could not be read with the GitHub CLI: {reason}")
        return 0
    text = report(json.loads(done.stdout), today)
    if text:
        print(text)
    return 0


if __name__ == "__main__":
    sys.exit(main())
