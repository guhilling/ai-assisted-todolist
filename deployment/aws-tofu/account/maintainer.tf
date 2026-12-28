# The role the environments are applied with (../environments): Gunnar, with MFA, for twelve hours
# at a time. This root itself stays an administrator's.
#
# It manages TaskFest's resources in qa and prod and nothing else in the account, which other
# projects share: what is named taskfest-<env>-*, or tagged project = taskfest where AWS generates
# the name. Where IAM cannot limit an action to a resource, the statement says so.
#
# **It cannot give itself more.** The environments create IAM roles, so it has to as well, and a
# role that may create roles could create an administrator. So it may only create and change roles
# that carry their environment's permissions boundary (boundary.tf), which it can neither edit nor
# take off, and this role's own name matches none of the patterns it may change.
#
# **It destroys no data**: it has no grant to delete a table or the attachments bucket, nor to read
# a secret's value or a person's file. That stops accidents, not intent -- whoever deploys a
# function's code can have it read what the function may read.
#
# In four policies, because a managed policy holds at most 6,144 characters.

locals {
  account = data.aws_caller_identity.current.account_id
  region  = var.region

  environments = keys(var.environments)
  hostnames    = values(var.environments)

  # taskfest-qa-, taskfest-prod-: what every name in an environment starts with. Not taskfest-
  # alone, which this root's own names start with too, the maintainer role's among them.
  prefixes = [for env in local.environments : "${var.project}-${env}-"]

  function_arns = [for p in local.prefixes : "arn:aws:lambda:${local.region}:${local.account}:function:${p}*"]
  role_arns     = [for p in local.prefixes : "arn:aws:iam::${local.account}:role/${p}*"]
}

data "aws_iam_policy_document" "maintainer_trust" {
  statement {
    actions = ["sts:AssumeRole"]

    principals {
      type        = "AWS"
      identifiers = ["arn:aws:iam::${local.account}:user/${var.maintainer_user}"]
    }

    condition {
      test     = "Bool"
      variable = "aws:MultiFactorAuthPresent"
      values   = ["true"]
    }
  }
}

resource "aws_iam_role" "maintainer" {
  name                 = "${var.project}-maintainer"
  description          = "Applies TaskFest's environments (deployment/aws-tofu/environments). Not the account root."
  assume_role_policy   = data.aws_iam_policy_document.maintainer_trust.json
  max_session_duration = 43200
}

# State, and the roles the environments' functions and workflows run as.
#
# AWS-0342, iam:PassRole: whoever creates a function gives it its role. Only the environments' own,
# each within its boundary, and only to Lambda and the scheduler.
#trivy:ignore:AWS-0342
data "aws_iam_policy_document" "maintainer_state_and_roles" {
  statement {
    sid       = "StateList"
    actions   = ["s3:ListBucket"]
    resources = ["arn:aws:s3:::${var.state_bucket}"]
  }

  # The environments' own state and its lock, not account/: that holds this role.
  statement {
    sid       = "EnvironmentState"
    actions   = ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"]
    resources = [for env in local.environments : "arn:aws:s3:::${var.state_bucket}/${env}/*"]
  }

  statement {
    sid = "RolesRead"
    actions = [
      "iam:GetRole",
      "iam:GetRolePolicy",
      "iam:ListAttachedRolePolicies",
      "iam:ListInstanceProfilesForRole",
      "iam:ListRolePolicies",
      "iam:TagRole",
      "iam:UntagRole",
    ]
    resources = local.role_arns
  }

  # Every change to a role, only while it carries its own environment's boundary; for
  # CreateRole and PutRolePermissionsBoundary the condition is on the boundary being set.
  # Deliberately absent: DeleteRolePermissionsBoundary, AttachRolePolicy, and anything on policies,
  # users or groups.
  dynamic "statement" {
    for_each = var.environments
    content {
      sid = "RolesWithinTheBoundary${title(statement.key)}"
      actions = [
        "iam:CreateRole",
        "iam:DeleteRole",
        "iam:DeleteRolePolicy",
        "iam:PutRolePermissionsBoundary",
        "iam:PutRolePolicy",
        "iam:UpdateAssumeRolePolicy",
        "iam:UpdateRole",
        "iam:UpdateRoleDescription",
      ]
      resources = ["arn:aws:iam::${local.account}:role/${var.project}-${statement.key}-*"]

      condition {
        test     = "StringEquals"
        variable = "iam:PermissionsBoundary"
        values   = [aws_iam_policy.boundary[statement.key].arn]
      }
    }
  }

  # A role is handed to a function or a schedule, never to another service.
  statement {
    sid       = "PassRoles"
    actions   = ["iam:PassRole"]
    resources = local.role_arns

    condition {
      test     = "StringEquals"
      variable = "iam:PassedToService"
      values   = ["lambda.amazonaws.com", "scheduler.amazonaws.com"]
    }
  }

  statement {
    sid       = "GitHubsIssuerRead"
    actions   = ["iam:GetOpenIDConnectProvider"]
    resources = [aws_iam_openid_connect_provider.github.arn]
  }

  statement {
    sid       = "GitHubsIssuerFind"
    actions   = ["iam:ListOpenIDConnectProviders"]
    resources = ["*"]
  }
}

# What holds data, and what holds secrets.
data "aws_iam_policy_document" "maintainer_data" {
  # Without DeleteTable. UpdateTable can take deletion protection off, which then still deletes
  # nothing.
  statement {
    sid = "Tables"
    actions = [
      "dynamodb:CreateTable",
      "dynamodb:DescribeContinuousBackups",
      "dynamodb:DescribeTable",
      "dynamodb:DescribeTimeToLive",
      "dynamodb:ListTagsOfResource",
      "dynamodb:TagResource",
      "dynamodb:UntagResource",
      "dynamodb:UpdateContinuousBackups",
      "dynamodb:UpdateTable",
      "dynamodb:UpdateTimeToLive",
    ]
    resources = [for p in local.prefixes : "arn:aws:dynamodb:${local.region}:${local.account}:table/${p}*"]
  }

  # The buckets' settings, by action group rather than s3:*, and none of their objects.
  statement {
    sid = "Buckets"
    actions = [
      "s3:CreateBucket",
      "s3:DeleteBucketPolicy",
      "s3:GetAccelerateConfiguration",
      "s3:GetBucket*",
      "s3:GetEncryptionConfiguration",
      "s3:GetLifecycleConfiguration",
      "s3:GetReplicationConfiguration",
      "s3:ListBucket",
      "s3:ListTagsForResource",
      "s3:PutBucket*",
      "s3:PutEncryptionConfiguration",
      "s3:PutLifecycleConfiguration",
      "s3:TagResource",
      "s3:UntagResource",
    ]
    resources = flatten([for p in local.prefixes : ["arn:aws:s3:::${p}site", "arn:aws:s3:::${p}attachments"]])
  }

  # The site's files are a release's, so its bucket may go. The attachments' may not.
  statement {
    sid       = "SiteBucketDelete"
    actions   = ["s3:DeleteBucket"]
    resources = [for p in local.prefixes : "arn:aws:s3:::${p}site"]
  }

  # The secrets, not their values: an administrator puts those in. A deleted one can be restored
  # for a week.
  statement {
    sid = "Secrets"
    actions = [
      "secretsmanager:CreateSecret",
      "secretsmanager:DeleteSecret",
      "secretsmanager:DescribeSecret",
      "secretsmanager:GetResourcePolicy",
      "secretsmanager:RestoreSecret",
      "secretsmanager:TagResource",
      "secretsmanager:UntagResource",
      "secretsmanager:UpdateSecret",
    ]
    resources = [for p in local.prefixes : "arn:aws:secretsmanager:${local.region}:${local.account}:secret:${p}*"]
  }

  # A plan reads both: the address the alarms mail, and the monitoring password, undecrypted, to
  # see that it exists. IAM cannot tell that from reading it decrypted.
  statement {
    sid     = "Parameters"
    actions = ["ssm:GetParameter"]
    resources = concat(
      ["arn:aws:ssm:${local.region}:${local.account}:parameter/${var.project}/alert-email"],
      [for env in local.environments : "arn:aws:ssm:${local.region}:${local.account}:parameter/${var.project}/${env}/*"],
    )
  }

  # qa's test accounts. AWS generates a pool's id, so it goes by the tag.
  statement {
    sid       = "UserPoolCreate"
    actions   = ["cognito-idp:CreateUserPool"]
    resources = ["*"]

    condition {
      test     = "StringEquals"
      variable = "aws:RequestTag/project"
      values   = [var.project]
    }
  }

  statement {
    sid = "UserPoolManage"
    actions = [
      "cognito-idp:AdminCreateUser",
      "cognito-idp:AdminDeleteUser",
      "cognito-idp:AdminDeleteUserAttributes",
      "cognito-idp:AdminGetUser",
      "cognito-idp:AdminUpdateUserAttributes",
      "cognito-idp:CreateUserPoolClient",
      "cognito-idp:CreateUserPoolDomain",
      "cognito-idp:DeleteUserPool",
      "cognito-idp:DeleteUserPoolClient",
      "cognito-idp:DeleteUserPoolDomain",
      "cognito-idp:DescribeUserPool",
      "cognito-idp:DescribeUserPoolClient",
      "cognito-idp:GetUserPoolMfaConfig",
      "cognito-idp:ListTagsForResource",
      "cognito-idp:SetUserPoolMfaConfig",
      "cognito-idp:TagResource",
      "cognito-idp:UntagResource",
      "cognito-idp:UpdateUserPool",
      "cognito-idp:UpdateUserPoolClient",
      "cognito-idp:UpdateUserPoolDomain",
    ]
    resources = ["arn:aws:cognito-idp:${local.region}:${local.account}:userpool/*"]

    condition {
      test     = "StringEquals"
      variable = "aws:ResourceTag/project"
      values   = [var.project]
    }
  }

  # Takes no resource.
  statement {
    sid       = "UserPoolDomainRead"
    actions   = ["cognito-idp:DescribeUserPoolDomain"]
    resources = ["*"]
  }
}

# The functions, what invokes them, and what watches them.
data "aws_iam_policy_document" "maintainer_functions" {
  statement {
    sid = "Functions"
    actions = [
      "lambda:AddPermission",
      "lambda:CreateAlias",
      "lambda:CreateFunction",
      "lambda:DeleteAlias",
      "lambda:DeleteFunction",
      "lambda:DeleteFunctionEventInvokeConfig",
      "lambda:GetAlias",
      "lambda:GetFunction",
      "lambda:GetFunctionCodeSigningConfig",
      "lambda:GetFunctionConfiguration",
      "lambda:GetFunctionEventInvokeConfig",
      "lambda:GetPolicy",
      "lambda:ListTags",
      "lambda:ListVersionsByFunction",
      "lambda:PublishVersion",
      "lambda:PutFunctionEventInvokeConfig",
      "lambda:RemovePermission",
      "lambda:TagResource",
      "lambda:UntagResource",
      "lambda:UpdateAlias",
      "lambda:UpdateFunctionCode",
      "lambda:UpdateFunctionConfiguration",
      "lambda:UpdateFunctionEventInvokeConfig",
    ]
    resources = local.function_arns
  }

  # The table's stream to its function: AWS generates the mapping's id, so by the function.
  statement {
    sid = "StreamMappings"
    actions = [
      "lambda:CreateEventSourceMapping",
      "lambda:DeleteEventSourceMapping",
      "lambda:GetEventSourceMapping",
      "lambda:UpdateEventSourceMapping",
    ]
    resources = ["*"]

    condition {
      test     = "ArnLike"
      variable = "lambda:FunctionArn"
      values   = local.function_arns
    }
  }

  # Its tags know no function to go by; nothing here is decided by a mapping's tags.
  statement {
    sid       = "StreamMappingTags"
    actions   = ["lambda:ListTags", "lambda:TagResource", "lambda:UntagResource"]
    resources = ["arn:aws:lambda:${local.region}:${local.account}:event-source-mapping:*"]
  }

  statement {
    sid = "Schedules"
    actions = [
      "scheduler:CreateSchedule",
      "scheduler:DeleteSchedule",
      "scheduler:GetSchedule",
      "scheduler:UpdateSchedule",
    ]
    resources = [for p in local.prefixes : "arn:aws:scheduler:${local.region}:${local.account}:schedule/default/${p}*"]
  }

  # HTTP APIs. API Gateway's actions are HTTP methods and its ids generated, and no other project
  # in the account has an HTTP API, so all of them rather than a tag that not every part carries.
  statement {
    sid = "HttpApis"
    actions = [
      "apigateway:DELETE",
      "apigateway:GET",
      "apigateway:PATCH",
      "apigateway:POST",
      "apigateway:PUT",
    ]
    resources = [
      "arn:aws:apigateway:${local.region}::/apis",
      "arn:aws:apigateway:${local.region}::/apis/*",
      "arn:aws:apigateway:${local.region}::/tags/*",
    ]
  }

  statement {
    sid = "LogGroups"
    actions = [
      "logs:CreateLogGroup",
      "logs:DeleteLogGroup",
      "logs:DeleteMetricFilter",
      "logs:DeleteRetentionPolicy",
      "logs:DeleteSubscriptionFilter",
      "logs:DescribeMetricFilters",
      "logs:DescribeSubscriptionFilters",
      "logs:ListTagsForResource",
      "logs:PutMetricFilter",
      "logs:PutRetentionPolicy",
      "logs:PutSubscriptionFilter",
      "logs:TagResource",
      "logs:UntagResource",
    ]
    resources = flatten([for p in local.prefixes : [
      "arn:aws:logs:${local.region}:${local.account}:log-group:/aws/lambda/${p}*",
      "arn:aws:logs:${local.region}:${local.account}:log-group:/aws/apigateway/${p}*",
    ]])
  }

  # What API Gateway asks of whoever switches a stage's access log on, and two lists of names. None
  # can be limited to ours.
  statement {
    sid = "LogDeliveryAndLists"
    actions = [
      "cloudwatch:DescribeAlarms",
      "logs:CreateLogDelivery",
      "logs:DeleteLogDelivery",
      "logs:DescribeLogGroups",
      "logs:DescribeResourcePolicies",
      "logs:GetLogDelivery",
      "logs:ListLogDeliveries",
      "logs:PutResourcePolicy",
      "logs:UpdateLogDelivery",
    ]
    resources = ["*"]
  }

  statement {
    sid = "AlarmsAndDashboards"
    actions = [
      "cloudwatch:DeleteAlarms",
      "cloudwatch:DeleteDashboards",
      "cloudwatch:GetDashboard",
      "cloudwatch:ListTagsForResource",
      "cloudwatch:PutDashboard",
      "cloudwatch:PutMetricAlarm",
      "cloudwatch:TagResource",
      "cloudwatch:UntagResource",
    ]
    resources = flatten([for p in local.prefixes : [
      "arn:aws:cloudwatch:${local.region}:${local.account}:alarm:${p}*",
      "arn:aws:cloudwatch::${local.account}:dashboard/${p}*",
    ]])
  }

  statement {
    sid = "AlertTopics"
    actions = [
      "sns:CreateTopic",
      "sns:DeleteTopic",
      "sns:GetSubscriptionAttributes",
      "sns:GetTopicAttributes",
      "sns:ListSubscriptionsByTopic",
      "sns:ListTagsForResource",
      "sns:SetSubscriptionAttributes",
      "sns:SetTopicAttributes",
      "sns:Subscribe",
      "sns:TagResource",
      "sns:Unsubscribe",
      "sns:UntagResource",
    ]
    resources = [for p in local.prefixes : "arn:aws:sns:${local.region}:${local.account}:${p}*"]
  }
}

# The way in: distribution, certificate, DNS records.
data "aws_iam_policy_document" "maintainer_edge" {
  # A distribution goes by its tag: created only with ours, changed, tags included, only when ours.
  statement {
    sid       = "DistributionCreate"
    actions   = ["cloudfront:CreateDistribution"]
    resources = ["*"]

    condition {
      test     = "StringEquals"
      variable = "aws:RequestTag/project"
      values   = [var.project]
    }
  }

  # Tagging while creating: it has no tags yet, so the request must carry ours.
  statement {
    sid       = "DistributionTagOnCreate"
    actions   = ["cloudfront:TagResource"]
    resources = ["arn:aws:cloudfront::${local.account}:distribution/*"]

    condition {
      test     = "StringEquals"
      variable = "aws:RequestTag/project"
      values   = [var.project]
    }

    condition {
      test     = "Null"
      variable = "aws:ResourceTag/project"
      values   = ["true"]
    }
  }

  statement {
    sid = "DistributionManage"
    actions = [
      "cloudfront:DeleteDistribution",
      "cloudfront:GetDistribution",
      "cloudfront:GetDistributionConfig",
      "cloudfront:ListTagsForResource",
      "cloudfront:TagResource",
      "cloudfront:UntagResource",
      "cloudfront:UpdateDistribution",
    ]
    resources = ["arn:aws:cloudfront::${local.account}:distribution/*"]

    condition {
      test     = "StringEquals"
      variable = "aws:ResourceTag/project"
      values   = [var.project]
    }
  }

  statement {
    sid = "EdgeFunctions"
    actions = [
      "cloudfront:DeleteFunction",
      "cloudfront:DescribeFunction",
      "cloudfront:GetFunction",
      "cloudfront:ListTagsForResource",
      "cloudfront:PublishFunction",
      "cloudfront:TagResource",
      "cloudfront:TestFunction",
      "cloudfront:UntagResource",
      "cloudfront:UpdateFunction",
    ]
    resources = [for p in local.prefixes : "arn:aws:cloudfront::${local.account}:function/${p}*"]
  }

  # None of these can be limited to ours. Creating touches nothing that exists. An origin access
  # control has a generated id and no tags, so changing or deleting one, another project's too,
  # stays an administrator's.
  statement {
    sid = "CloudFrontCreateAndRead"
    actions = [
      "cloudfront:CreateFunction",
      "cloudfront:CreateOriginAccessControl",
      "cloudfront:GetCachePolicy",
      "cloudfront:GetOriginAccessControl",
      "cloudfront:GetOriginRequestPolicy",
      "cloudfront:ListCachePolicies",
      "cloudfront:ListOriginRequestPolicies",
    ]
    resources = ["*"]
  }

  # In us-east-1, for CloudFront: requested only for the environments' names and with our tag.
  statement {
    sid       = "CertificateRequest"
    actions   = ["acm:AddTagsToCertificate", "acm:RequestCertificate"]
    resources = ["*"]

    condition {
      test     = "StringEquals"
      variable = "aws:RequestTag/project"
      values   = [var.project]
    }

    condition {
      test     = "ForAllValues:StringEquals"
      variable = "acm:DomainNames"
      values   = local.hostnames
    }
  }

  # Without this, the statement above would also let the role put our tag on another project's
  # certificate and then manage it: tagging an existing one sends no domain names, and a
  # ForAllValues condition is met when there are none.
  statement {
    sid       = "CertificateKeepOthers"
    effect    = "Deny"
    actions   = ["acm:AddTagsToCertificate", "acm:RemoveTagsFromCertificate"]
    resources = ["*"]

    condition {
      test     = "Null"
      variable = "aws:ResourceTag/project"
      values   = ["false"]
    }

    condition {
      test     = "StringNotEquals"
      variable = "aws:ResourceTag/project"
      values   = [var.project]
    }
  }

  statement {
    sid = "CertificateManage"
    actions = [
      "acm:DeleteCertificate",
      "acm:DescribeCertificate",
      "acm:GetCertificate",
      "acm:ListTagsForCertificate",
      "acm:RemoveTagsFromCertificate",
      "acm:UpdateCertificateOptions",
    ]
    resources = ["arn:aws:acm:us-east-1:${local.account}:certificate/*"]

    condition {
      test     = "StringEquals"
      variable = "aws:ResourceTag/project"
      values   = [var.project]
    }
  }

  # The zone is shared. Only the environments' names and their certificates' validation records;
  # Route 53 evaluates the condition on every change.
  statement {
    sid       = "ZoneRecords"
    actions   = ["route53:ChangeResourceRecordSets"]
    resources = [data.aws_route53_zone.cloud.arn]

    condition {
      test     = "ForAllValues:StringLike"
      variable = "route53:ChangeResourceRecordSetsNormalizedRecordNames"
      values   = flatten([for name in local.hostnames : [name, "_*.${name}"]])
    }

    condition {
      test     = "ForAllValues:StringEquals"
      variable = "route53:ChangeResourceRecordSetsRecordTypes"
      values   = ["A", "AAAA", "CNAME"]
    }
  }

  statement {
    sid       = "ZoneRead"
    actions   = ["route53:GetHostedZone", "route53:ListResourceRecordSets", "route53:ListTagsForResource"]
    resources = [data.aws_route53_zone.cloud.arn]
  }

  statement {
    sid       = "ZoneLookup"
    actions   = ["route53:GetChange", "route53:ListHostedZones", "route53:ListHostedZonesByName"]
    resources = ["*"]
  }
}

locals {
  maintainer_policies = {
    state-and-roles = data.aws_iam_policy_document.maintainer_state_and_roles.json
    data            = data.aws_iam_policy_document.maintainer_data.json
    functions       = data.aws_iam_policy_document.maintainer_functions.json
    edge            = data.aws_iam_policy_document.maintainer_edge.json
  }
}

resource "aws_iam_policy" "maintainer" {
  for_each = local.maintainer_policies

  name        = "${var.project}-maintainer-${each.key}"
  description = "Part of what ${var.project}-maintainer may do (account/maintainer.tf)"
  policy      = each.value
}

resource "aws_iam_role_policy_attachment" "maintainer" {
  for_each = local.maintainer_policies

  role       = aws_iam_role.maintainer.name
  policy_arn = aws_iam_policy.maintainer[each.key].arn
}
