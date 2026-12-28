"""Tests of deployment/aws-tofu/check-boundary.py."""

import importlib.util
import pathlib
import unittest

PATH = pathlib.Path(__file__).resolve().parents[2] / "deployment/aws-tofu/check-boundary.py"
SPEC = importlib.util.spec_from_file_location("check_boundary", PATH)
check = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(check)


def policy(*actions, extra=""):
    listed = ", ".join(f'"{action}"' for action in actions)
    return f'data "aws_iam_policy_document" "p" {{\n  statement {{\n    actions = [{listed}]\n{extra}  }}\n}}\n'


ROLE = 'resource "aws_iam_role" "api" {\n  name = "api"\n%s}\n'
BOUNDED = ROLE % "  permissions_boundary = local.permissions_boundary\n"


class CheckBoundary(unittest.TestCase):
    def test_nothing_to_say_when_the_boundary_has_every_action(self):
        self.assertEqual([], check.problems(BOUNDED + policy("s3:GetObject"), policy("s3:GetObject", "s3:PutObject")))

    def test_an_action_missing_from_the_boundary_is_named(self):
        found = check.problems(policy("s3:GetObject", "sqs:SendMessage"), policy("s3:GetObject"))
        self.assertEqual(1, len(found))
        self.assertIn("sqs:SendMessage", found[0])

    def test_a_list_over_several_lines_is_read(self):
        source = policy("X").replace('["X"]', '[\n      # why\n      "s3:GetObject",\n      "sqs:SendMessage",\n    ]')
        self.assertEqual({"s3:GetObject", "sqs:SendMessage"}, check.actions(source))

    def test_a_trust_or_bucket_policy_is_no_roles(self):
        self.assertEqual(set(), check.actions(policy("s3:*", extra="    principals {\n    }\n")))

    def test_a_role_without_the_boundary_is_named(self):
        self.assertIn("aws_iam_role.api", check.problems(ROLE % "", "")[0])

    def test_a_commented_out_boundary_does_not_count(self):
        self.assertEqual(1, len(check.problems(ROLE % "  # permissions_boundary = local.permissions_boundary\n", "")))

    def test_the_repository_itself_passes(self):
        self.assertEqual(0, check.main())


if __name__ == "__main__":
    unittest.main()
