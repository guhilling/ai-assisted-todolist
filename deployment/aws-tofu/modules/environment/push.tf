# Push notifications (#277): the `push` function, which sends a change to a task to its owner's
# other devices, through APNs to an iPhone and FCM to an Android phone
# (doc/deployment/serverless.md, Push). The function itself, its role, log group and alias are one
# of the jobs in serverless-jobs.tf, beside its errors alarm; this file is what is particular to
# it: the APNs key's secret, its settings, its role's policy and how long an event may wait. The
# API's leave to invoke it, and the setting that names it, are in serverless.tf.
#
# The function exists in both environments from the start, so the deploy, which deploys every
# function, never finds it missing; until `push_notifications.ios_offered` or `android_offered` it
# has no platform's settings, and the API, without TASKFEST_PUSH_FUNCTION, invokes nothing. The two
# are apart so that an APNs key not yet in, which stops the function's every start, can hold up
# iPhones alone and never Android.
#
# The APNs key is put into Secrets Manager by hand, like Apple's sign-in key (sign-in.tf). FCM needs
# no key: Google's Workload Identity Federation trades the function's AWS credentials for a token,
# set up by hand in the environment's Google project (doc/deployment/names-and-certificates.md).
#
# About $0.40 a month for the secret, from when its key id is given; the function bills per push.

locals {
  push_function = "${local.name}-push"
  apns_key      = "${local.name}-apns-key"

  apns_key_exists = var.push_notifications.apns_key_id != ""
  # Each platform is sent to once offered; the variable's validations make sure it is offered only
  # with all its ids.
  push_ios     = var.push_notifications.ios_offered
  push_android = var.push_notifications.android_offered
  push_offered = local.push_ios || local.push_android

  # The pool's provider that trusts the function's role, as Google's STS names it.
  google_wif_audience = join("/", [
    "//iam.googleapis.com/projects/${var.push_notifications.google_project_number}",
    "locations/global/workloadIdentityPools/${var.push_notifications.google_pool_id}",
    "providers/${var.push_notifications.google_provider_id}",
  ])

  push_settings = merge({ TABLE_NAME = aws_dynamodb_table.data.name }, local.push_ios ? {
    TASKFEST_APNS_KEY_SECRET_ARN = aws_secretsmanager_secret.apns_key[0].arn
    TASKFEST_APNS_KEY_ID         = var.push_notifications.apns_key_id
    TASKFEST_APNS_TEAM_ID        = var.push_notifications.apns_team_id
    # The app's bundle id in this environment, which an APNs token is for (sign-in.tf).
    TASKFEST_APNS_TOPIC = local.ios_bundle_id
    } : {}, local.push_android ? {
    TASKFEST_FCM_PROJECT_ID         = var.push_notifications.fcm_project_id
    TASKFEST_GOOGLE_WIF_AUDIENCE    = local.google_wif_audience
    TASKFEST_GOOGLE_SERVICE_ACCOUNT = var.push_notifications.google_service_account
  } : {})
}

# The APNs key (.p8), limited to this environment's app: push signs its provider tokens with it.
# Created empty once its key id is given, the value put in by hand, never through OpenTofu.
# AWS-0098, as for the sign-in secrets (sign-in.tf).
#trivy:ignore:AWS-0098
resource "aws_secretsmanager_secret" "apns_key" {
  count = local.apns_key_exists ? 1 : 0

  name                    = local.apns_key
  description             = "The ${var.environment} APNs key (.p8) for push notifications. Value set by hand, never by OpenTofu."
  recovery_window_in_days = 7

  tags = { Name = local.apns_key }
}

# push: the reads and the one delete store.Devices and store.Current make -- the task (GetItem),
# the devices (Query), their sessions (BatchGetItem), the installation's index (GetItem), and a
# device its push service no longer knows deleted with its index in one transaction (DeleteItem;
# TransactWriteItems is authorised per item, as for the API) -- the APNs key while iPhones are
# offered, and its log. FCM's token comes from Google for the role's own credentials, which need
# no permission.
data "aws_iam_policy_document" "job_push" {
  statement {
    sid = "ReadTasksAndDevicesForgetGoneOnes"
    actions = [
      "dynamodb:BatchGetItem",
      "dynamodb:DeleteItem",
      "dynamodb:GetItem",
      "dynamodb:Query",
    ]
    resources = [aws_dynamodb_table.data.arn]
  }

  dynamic "statement" {
    for_each = local.push_ios ? aws_secretsmanager_secret.apns_key[*].arn : []
    content {
      sid       = "ReadTheApnsKeyAtAColdStart"
      actions   = ["secretsmanager:GetSecretValue"]
      resources = [statement.value]
    }
  }

  statement {
    sid       = "WriteItsOwnLogs"
    actions   = ["logs:CreateLogStream", "logs:PutLogEvents"]
    resources = ["${aws_cloudwatch_log_group.job["push"].arn}:*"]
  }
}

# A push is news only while the change is: an event Lambda could not run, throttled or failing,
# is dropped after five minutes rather than kept for the default six hours, so a phone is never
# told hours late that a task was added. The default two retries stay, within that time.
resource "aws_lambda_function_event_invoke_config" "push" {
  function_name                = aws_lambda_function.job["push"].function_name
  qualifier                    = aws_lambda_alias.job["push"].name
  maximum_event_age_in_seconds = 300
  maximum_retry_attempts       = 2
}
