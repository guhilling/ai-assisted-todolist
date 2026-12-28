#!/usr/bin/env python3
"""
Fails when a role in the environments could be stopped by its permissions boundary.

Run it from anywhere:

    python3 deployment/aws-tofu/check-boundary.py

A role may do only what both its policy and its boundary (account/boundary.tf) allow. An action
added to a policy in modules/environment and forgotten in the boundary plans and applies without a
word, and is refused when the function first needs it. So every action the module's policies name
has to be in the boundary, and every role has to carry it, without which the maintainer role may not
touch it. Only the actions are compared: the resources are patterns on both sides.
"""

import pathlib
import re
import sys

HERE = pathlib.Path(__file__).resolve().parent
# A block at the top level: what `tofu fmt` leaves is closed by the first brace in column one.
BLOCK = re.compile(r'^(?:data|resource) "(\w+)" "(\w+)" \{\n(.*?)^\}', re.MULTILINE | re.DOTALL)
ACTIONS = re.compile(r"^\s*actions\s*=\s*\[(.*?)\]", re.MULTILINE | re.DOTALL)
COMMENT = re.compile(r"^\s*#.*$", re.MULTILINE)


def blocks(source, kind):
    """The name and the body, comments left out, of every block of a kind."""
    return [
        (name, body)
        for found, name, body in BLOCK.findall(COMMENT.sub("", source))
        if found == kind
    ]


def actions(source):
    """Every action the policies in `source` give a role. One naming principals is no role's: it is
    a trust policy or a bucket's."""
    return {
        action
        for _, body in blocks(source, "aws_iam_policy_document")
        if "principals {" not in body
        for listed in ACTIONS.findall(body)
        for action in re.findall(r'"([^"]+)"', listed)
    }


def problems(module, boundary):
    """What is wrong, a line each, given the source of the module and of the boundary."""
    missing = sorted(actions(module) - actions(boundary))
    unbounded = sorted(
        name
        for name, body in blocks(module, "aws_iam_role")
        if not re.search(r"^\s*permissions_boundary\s*=\s*local\.permissions_boundary$", body, re.MULTILINE)
    )
    return [f"{action} is given to a role, but is not in account/boundary.tf" for action in missing] + [
        f"aws_iam_role.{name} has no permissions_boundary = local.permissions_boundary" for name in unbounded
    ]


def main():
    module = "\n".join(path.read_text() for path in sorted((HERE / "modules/environment").glob("*.tf")))
    found = problems(module, (HERE / "account/boundary.tf").read_text())
    for problem in found:
        print(problem, file=sys.stderr)
    if found:
        return 1
    print("Every role carries the boundary, and the boundary allows every action they are given.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
