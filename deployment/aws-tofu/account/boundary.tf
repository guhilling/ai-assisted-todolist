# The permissions boundary of each environment: the most any role in it can ever do, whatever its
# own policy says. A role may do only what both allow, so this grants nothing by itself.
#
# It is what lets the maintainer role (maintainer.tf) manage the environments' roles without being
# able to make itself an administrator through one of them. It is here, not in the module, because
# whoever could edit it could do just that.
#
# **An action given to a role in the module has to be here too**, or AWS refuses it at run time,
# after an apply that looked fine. check-boundary.py compares the two in CI. So this root is
# applied first, by an administrator, and the environment after it.

data "aws_iam_policy_document" "boundary" {
  for_each = var.environments

  statement {
    sid = "Table"
    actions = [
      "dynamodb:BatchGetItem",
      "dynamodb:BatchWriteItem",
      "dynamodb:ConditionCheckItem",
      "dynamodb:DeleteItem",
      "dynamodb:DescribeStream",
      "dynamodb:GetItem",
      "dynamodb:GetRecords",
      "dynamodb:GetShardIterator",
      "dynamodb:PutItem",
      "dynamodb:Query",
      "dynamodb:Scan",
      "dynamodb:UpdateItem",
    ]
    resources = ["arn:aws:dynamodb:${local.region}:${local.account}:table/${var.project}-${each.key}-*"]
  }

  # The replay looks at every table's recovery window (serverless-jobs.tf): settings, no data. The
  # lists take no resource.
  statement {
    sid = "EveryTablesBackups"
    actions = [
      "dynamodb:DescribeContinuousBackups",
      "dynamodb:ListBackups",
      "dynamodb:ListStreams",
      "dynamodb:ListTables",
    ]
    resources = ["*"]
  }

  statement {
    sid       = "Files"
    actions   = ["s3:DeleteObject", "s3:GetObject", "s3:ListBucket", "s3:PutObject"]
    resources = ["arn:aws:s3:::${var.project}-${each.key}-*"]
  }

  statement {
    sid       = "Secrets"
    actions   = ["secretsmanager:GetSecretValue"]
    resources = ["arn:aws:secretsmanager:${local.region}:${local.account}:secret:${var.project}-${each.key}-*"]
  }

  statement {
    sid       = "Parameters"
    actions   = ["ssm:GetParameter"]
    resources = ["arn:aws:ssm:${local.region}:${local.account}:parameter/${var.project}/${each.key}/*"]
  }

  # AWS's own keys behind the secrets, the parameters and the functions' settings, whose key policies
  # and grants already let the account's roles use them: here only so that the boundary does not
  # stand in the way. The project has no key of its own.
  statement {
    sid       = "AwsManagedKeys"
    actions   = ["kms:Decrypt"]
    resources = ["arn:aws:kms:${local.region}:${local.account}:key/*"]
  }

  # Invoked by the scheduler and the API, deployed by the deploy role.
  statement {
    sid = "Functions"
    actions = [
      "lambda:GetAlias",
      "lambda:GetFunction",
      "lambda:GetFunctionConfiguration",
      "lambda:InvokeFunction",
      "lambda:PublishVersion",
      "lambda:UpdateAlias",
      "lambda:UpdateFunctionCode",
    ]
    resources = ["arn:aws:lambda:${local.region}:${local.account}:function:${var.project}-${each.key}-*"]
  }

  statement {
    sid       = "Logs"
    actions   = ["logs:CreateLogStream", "logs:PutLogEvents"]
    resources = ["arn:aws:logs:${local.region}:${local.account}:log-group:/aws/lambda/${var.project}-${each.key}-*"]
  }

  # The live tests: a new password for the environment's own test accounts.
  statement {
    sid       = "TestAccounts"
    actions   = ["cognito-idp:AdminSetUserPassword"]
    resources = ["arn:aws:cognito-idp:${local.region}:${local.account}:userpool/*"]

    condition {
      test     = "StringEquals"
      variable = "aws:ResourceTag/project"
      values   = [var.project]
    }

    condition {
      test     = "StringEquals"
      variable = "aws:ResourceTag/env"
      values   = [each.key]
    }
  }

  # Takes no resource; names and ids only.
  statement {
    sid       = "FindThePoolByName"
    actions   = ["cognito-idp:ListUserPools"]
    resources = ["*"]
  }
}

resource "aws_iam_policy" "boundary" {
  for_each = var.environments

  # The module names it the same way (modules/environment/locals.tf).
  name        = "${var.project}-${each.key}-boundary"
  description = "The most any role of TaskFest's ${each.key} environment can do (account/boundary.tf)"
  policy      = data.aws_iam_policy_document.boundary[each.key].json
}
