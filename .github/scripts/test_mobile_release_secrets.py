"""
Pins down that the mobile release gets every secret it reads when release.yml calls it.

A called workflow sees only the secrets its `workflow_call` declares and its caller passes, its own
environment's included: one left out reads empty in the release, though it is set in app-stores
and a build started by hand finds it. That happened twice: to every store credential in v1.1.0,
and to Firebase's google-services.json in v1.9.0 (#277). The secrets the build reads by name
from its matrix (`secrets[matrix.google-services]`) count too.

Run with:  python3 -m unittest discover -s .github/scripts -p 'test_*.py'
"""

import pathlib
import re
import unittest

WORKFLOWS = pathlib.Path(__file__).resolve().parents[1] / "workflows"


def read_by_mobile_release(text):
    """Every secret mobile-release.yml reads: by name, and by name from its matrix."""
    return set(re.findall(r"secrets\.([A-Z][A-Z0-9_]*)", text)) | set(
        re.findall(r"google-services: ([A-Z][A-Z0-9_]*)", text))


def declared_by_mobile_release(text):
    """The secrets under `on: workflow_call: secrets:`."""
    block = re.search(r"\n  workflow_call:\n(?:    #.*\n)*    secrets:\n((?:      .*\n|\s*#.*\n)*)", text)
    if not block:
        return set()
    return set(re.findall(r"^      ([A-Z][A-Z0-9_]*):\s*$", block.group(1), re.MULTILINE))


def passed_by_release(text):
    """The secrets release.yml's job that calls mobile-release.yml hands on."""
    job = re.search(r"uses: \./\.github/workflows/mobile-release\.yml\n    secrets:\n((?:      .*\n)*)", text)
    if not job:
        return set()
    return set(re.findall(r"^      ([A-Z][A-Z0-9_]*): \$\{\{ secrets\.\1 \}\}", job.group(1), re.MULTILINE))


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


if __name__ == "__main__":
    unittest.main()
