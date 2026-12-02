"""
Pins down that the mobile release gets every secret it reads when release.yml calls it.

A called workflow sees only the secrets its `workflow_call` declares and its caller passes, its own
environment's included: one left out reads empty in the release, though it is set in app-stores
and a build started by hand finds it. That happened twice: to every store credential in v1.1.0,
and to Firebase's google-services.json in v1.9.0 (#277). The secrets the build reads by name
from its matrix (`secrets[matrix.google-services]`) count too.

The workflows are read as text, since the scripts' tests run without PyYAML.

Run with:  python3 -m unittest discover -s .github/scripts -p 'test_*.py'
"""

import pathlib
import re
import unittest

WORKFLOWS = pathlib.Path(__file__).resolve().parents[1] / "workflows"
NAME = r"[A-Z][A-Z0-9_]*"
# GitHub's own, which a workflow_call may not declare and a caller cannot pass.
RESERVED = {"GITHUB_TOKEN"}


def without_comments(text):
    return "\n".join(line for line in text.splitlines() if not line.lstrip().startswith("#"))


def read_by_mobile_release(text):
    """Every secret mobile-release.yml reads: by name, and by name from a matrix key
    (`secrets[matrix.<key>]`, every value of `<key>:` in the file, quoted or not). Any other
    `secrets[...]` form, or a value of such a key that is no secret's name, is one this test cannot
    follow, and fails it."""
    text = without_comments(text)
    names = set(re.findall(rf"secrets\.({NAME})", text))
    for key in re.findall(r"secrets\[matrix\.([\w-]+)\]", text):
        for value in re.findall(rf"^\s*(?:- )?{re.escape(key)}:\s*(.*?)\s*(?:#.*)?$", text, re.MULTILINE):
            name = re.fullmatch(rf"(['\"]?)({NAME})\1", value)
            if not name:
                raise AssertionError(f"matrix value this test cannot read: {key}: {value}")
            names.add(name.group(2))
    unfollowed = re.findall(r"secrets\[(?!matrix\.[\w-]+\])[^\]]*\]", text)
    if unfollowed:
        raise AssertionError(f"secrets read in a form this test cannot follow: {unfollowed}")
    return names - RESERVED


def block(text, start, indent):
    """The lines after the line matching `start`, up to the next line indented `indent` spaces or
    less; blank lines and comments included."""
    lines = text.splitlines()
    at = next(i for i, line in enumerate(lines) if re.match(start, line))
    end = next((i for i in range(at + 1, len(lines))
                if lines[i].strip() and not lines[i].lstrip().startswith("#")
                and len(lines[i]) - len(lines[i].lstrip()) <= indent), len(lines))
    return "\n".join(lines[at + 1:end])


def declared_by_mobile_release(text):
    """The secrets under `on: workflow_call: secrets:`."""
    call = block(text, r"^  workflow_call:\s*$", 2)
    return set(re.findall(rf"^      ({NAME}):\s*$", block(call, r"^    secrets:\s*$", 4), re.MULTILINE))


def passed_by_release(text):
    """The secrets each job of release.yml that calls mobile-release.yml hands on, those that every
    such job passes."""
    jobs = re.findall(r"^  ([\w-]+):\s*$", block(text, r"^jobs:\s*$", 0), re.MULTILINE)
    passed = None
    for job in jobs:
        body = block(text, rf"^  {re.escape(job)}:\s*$", 2)
        if not re.search(r"^    uses: \./\.github/workflows/mobile-release\.yml\s*(?:#.*)?$", body, re.MULTILINE):
            continue
        names = set(re.findall(rf"^      ({NAME}): \$\{{\{{ secrets\.\1 \}}\}}\s*$",
                               block(body, r"^    secrets:\s*$", 4), re.MULTILINE))
        passed = names if passed is None else passed & names
    if passed is None:
        raise AssertionError("no job in release.yml calls mobile-release.yml")
    return passed


class MobileReleaseSecretsTest(unittest.TestCase):

    def setUp(self):
        self.mobile = (WORKFLOWS / "mobile-release.yml").read_text()
        self.release = (WORKFLOWS / "release.yml").read_text()

    def test_reads_some_secrets(self):
        # Guards the patterns themselves: an empty set would make the checks below pass on nothing.
        self.assertIn("APPLE_API_KEY", read_by_mobile_release(self.mobile))
        self.assertIn("TASKFEST_QA_GOOGLE_SERVICES_JSON", read_by_mobile_release(self.mobile))

    def test_declares_every_secret_it_reads(self):
        missing = read_by_mobile_release(self.mobile) - declared_by_mobile_release(self.mobile)
        self.assertEqual(set(), missing, "read by mobile-release.yml, not declared under workflow_call")

    def test_release_passes_every_secret_it_declares(self):
        missing = declared_by_mobile_release(self.mobile) - passed_by_release(self.release)
        self.assertEqual(set(), missing, "declared by mobile-release.yml, not passed by release.yml")


class ParsingTest(unittest.TestCase):

    CALLED = """on:
  workflow_call:
    inputs:
      platform:
        type: string
    secrets:
      STORE_KEY:
        required: false

      # Firebase's.
      FIREBASE_QA:
        required: false
  workflow_dispatch:
jobs:
  android:
    strategy:
      matrix:
        include:
          - variant: qa
            keystore: KEYSTORE_QA
    steps:
      # was secrets.OLD_KEY
      - env:
          A: ${{ secrets.STORE_KEY }}
          B: ${{ secrets[matrix.keystore] }}
          C: ${{ secrets.GITHUB_TOKEN }}
"""

    def test_reads_by_any_matrix_key_and_ignores_comments_and_github_token(self):
        self.assertEqual({"STORE_KEY", "KEYSTORE_QA"}, read_by_mobile_release(self.CALLED))

    def test_reads_quoted_matrix_values(self):
        called = "matrix:\n  include:\n    - keystore: 'KEYSTORE_QA'\n    - keystore: \"KEYSTORE_PROD\"\nB: ${{ secrets[matrix.keystore] }}\n"
        self.assertEqual({"KEYSTORE_QA", "KEYSTORE_PROD"}, read_by_mobile_release(called))

    def test_a_matrix_value_it_cannot_read_fails(self):
        with self.assertRaises(AssertionError):
            read_by_mobile_release("matrix:\n  include:\n    - keystore: ${{ vars.X }}\nB: ${{ secrets[matrix.keystore] }}\n")

    def test_a_secrets_read_it_cannot_follow_fails(self):
        with self.assertRaises(AssertionError):
            read_by_mobile_release("env:\n  A: ${{ secrets[format('X_{0}', matrix.variant)] }}\n")

    def test_declarations_across_blank_lines_and_after_inputs(self):
        self.assertEqual({"STORE_KEY", "FIREBASE_QA"}, declared_by_mobile_release(self.CALLED))

    def test_passed_with_inputs_before_and_checked_in_every_calling_job(self):
        caller = """jobs:
  mobile:
    uses: ./.github/workflows/mobile-release.yml
    with:
      platform: both
    secrets:
      STORE_KEY: ${{ secrets.STORE_KEY }}
      FIREBASE_QA: ${{ secrets.FIREBASE_QA }}
  again:
    secrets:
      STORE_KEY: ${{ secrets.STORE_KEY }}
    uses: ./.github/workflows/mobile-release.yml
  retry:
    uses: ./.github/workflows/mobile-release.yml  # Android only
    secrets:
      FIREBASE_QA: ${{ secrets.FIREBASE_QA }}
  other:
    runs-on: ubuntu-26.04
"""
        self.assertEqual(set(), passed_by_release(caller))


if __name__ == "__main__":
    unittest.main()
