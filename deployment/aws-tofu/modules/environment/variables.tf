variable "project" {
  description = "Name prefix for every resource, so one account can hold more than this."
  type        = string
  default     = "taskfest"
}

variable "environment" {
  description = "Which environment this is. Everything is tagged with it, which splits the costs by environment."
  type        = string

  validation {
    condition     = contains(["qa", "prod"], var.environment)
    error_message = "environment must be qa or prod: the tag drives cost attribution and the IAM policies."
  }
}

variable "github_oidc_repository" {
  description = <<-EOT
    The repository whose workflows may assume this environment's deploy role, exactly as GitHub
    writes it into the OIDC token's `sub` claim after `repo:`. Part of the trust condition, so a
    token from any other repository is refused.

    The repository uses GitHub's *immutable subject*, so this is owner@id/name@id rather than
    owner/name: a repository deleted and recreated under the same name, or a rename, gets new
    ids and is refused, where the plain name could not tell them apart. The value is what
    `gh api repos/<owner>/<repo>/actions/oidc/customization/sub` reports as sub_claim_prefix,
    without the leading `repo:`. A plain owner/name here was why the first deploy could not
    assume the role.

    It has a default because it is a property of the project rather than of an environment --
    keeping it out of the values files, which exist for what actually differs between qa and
    prod.
  EOT
  type        = string
  default     = "guhilling@2537533/ai-assisted-todolist@1383592232"
}

variable "log_retention_days" {
  description = "How long the Go backend's logs are kept. Shorter in qa than in prod, per doc/deployment/observability.md."
  type        = number
}

variable "hostname" {
  description = "The environment's public name, which CloudFront answers on."
  type        = string
}

variable "dns_zone" {
  description = "The existing Route 53 zone the hostname lives in. A property of the project, not of an environment."
  type        = string
  default     = "cloud.hilling.de"
}

variable "google_ios_client_id" {
  description = <<-EOT
    The Google OAuth client of this environment's iOS app (#280). Google's iOS SDK issues ID tokens
    for it rather than for the web client, so the backend accepts it as an audience too. Not a
    secret: it is in the app. Empty leaves the backend accepting no iOS app's tokens.
  EOT
  type        = string
  default     = ""
}

variable "apple_sign_in" {
  description = <<-EOT
    Sign in with Apple on the website (#281), a provider beside Google. The Services ID, the key's
    id and the team id are from the Apple developer account and not secrets; the key itself is in
    Secrets Manager (sign-in.tf), put in by hand. A Services ID creates the secret; `offered` turns
    the provider on, and only once the key is in: the function reads it when an Apple sign-in first
    needs it (#801), and an empty secret would fail every Apple sign-in with a 502.
  EOT
  type = object({
    services_id = string
    key_id      = string
    team_id     = string
    offered     = bool
  })
  default = { services_id = "", key_id = "", team_id = "", offered = false }

  validation {
    condition     = !var.apple_sign_in.offered || (var.apple_sign_in.services_id != "" && var.apple_sign_in.key_id != "" && var.apple_sign_in.team_id != "")
    error_message = "Offering Sign in with Apple needs its Services ID, key id and team id."
  }
}

variable "push_notifications" {
  description = <<-EOT
    Push notifications to the apps (#277, push.tf): what the `push` function sends with, none of it
    a secret. For iPhones, APNs: the id of the environment's key (.p8) and the Apple team's id. A
    key id creates the secret the key goes into, by hand (sign-in.tf has Apple's sign-in key made
    the same way). For Android, FCM through Workload Identity Federation: the Firebase project's
    id, the Google project's number, the workload identity pool's and its AWS provider's ids, and
    the email of the service account that may send. Each platform's ids come all or none.

    `ios_offered` and `android_offered` send to each platform, and either lets the API hand its
    changes to the function. iPhones only once the APNs key is in, since an empty secret stops the
    function's every start; apart, so that it can never stop Android. The function exists either
    way, without settings, sending nothing. doc/deployment/names-and-certificates.md has the steps,
    on and off.
  EOT
  type = object({
    apns_key_id            = string
    apns_team_id           = string
    fcm_project_id         = string
    google_project_number  = string
    google_pool_id         = string
    google_provider_id     = string
    google_service_account = string
    ios_offered            = bool
    android_offered        = bool
  })
  default = {
    apns_key_id            = ""
    apns_team_id           = ""
    fcm_project_id         = ""
    google_project_number  = ""
    google_pool_id         = ""
    google_provider_id     = ""
    google_service_account = ""
    ios_offered            = false
    android_offered        = false
  }

  validation {
    condition     = (var.push_notifications.apns_key_id == "") == (var.push_notifications.apns_team_id == "")
    error_message = "push_notifications needs APNs' key id and team id both, or neither."
  }

  validation {
    condition = length(toset([for id in [
      var.push_notifications.fcm_project_id,
      var.push_notifications.google_project_number,
      var.push_notifications.google_pool_id,
      var.push_notifications.google_provider_id,
      var.push_notifications.google_service_account,
    ] : id == ""])) == 1
    error_message = "push_notifications needs FCM's project id, the Google project number, pool id, provider id and service account all, or none."
  }

  # The number, not the id: Google's STS names a provider by its project's number.
  validation {
    condition     = var.push_notifications.google_project_number == "" || can(regex("^[0-9]+$", var.push_notifications.google_project_number))
    error_message = "push_notifications.google_project_number is the Google project's number, digits only, not its id."
  }

  validation {
    condition     = !var.push_notifications.ios_offered || var.push_notifications.apns_key_id != ""
    error_message = "Offering push to iPhones needs APNs' key id and team id."
  }

  validation {
    condition     = !var.push_notifications.android_offered || var.push_notifications.fcm_project_id != ""
    error_message = "Offering push to Android needs FCM's project id and the Google ids."
  }
}

variable "google_client_id" {
  description = <<-EOT
    The Google OAuth client this environment signs in with, from the Google console. Not a
    secret -- it is part of every sign-in redirect -- so it is in terraform.tfvars; the client
    secret is in Secrets Manager (sign-in.tf). Empty means sign-in stays off in this environment.
  EOT
  type        = string
  default     = ""
}

variable "test_sign_in" {
  description = <<-EOT
    Whether this environment has the test accounts its live tests sign in with: a Cognito user pool
    beside Google, offered as a second sign-in provider (test-sign-in.tf, #190). qa only -- prod
    signs in with Google alone.
  EOT
  type        = bool
  default     = false

  # Not a convention but a check, because qa is written into what it creates: the mobile app's
  # client returns to the qa build's URL scheme (test-sign-in.tf), and prod's build has another.
  validation {
    condition     = !var.test_sign_in || var.environment == "qa"
    error_message = "test_sign_in is for qa only: the mobile app's test client returns to the qa build's URL scheme."
  }
}

variable "table_name" {
  description = <<-EOT
    The Go backend's table, when it is not the one this module names itself: set to a restored
    table's name when the functions are switched to it (doc/deployment/serverless.md).
  EOT
  type        = string
  default     = ""
}

variable "table_point_in_time_recovery" {
  description = "Whether the Go backend's table keeps point-in-time recovery (#553): prod only."
  type        = bool
  default     = false
}

variable "monitoring_endpoint" {
  description = <<-EOT
    The shared monitoring server's HTTPS address (#508, guhilling/monitoring), to which logship
    sends the functions' and the HTTP API's logs, or empty to send nothing. Where it is set, the
    sender's password must be in the SSM SecureString /<project>/<environment>/monitoring-password
    before the apply (doc/deployment/observability.md).
  EOT
  type        = string
  default     = ""

  validation {
    condition     = var.monitoring_endpoint == "" || startswith(var.monitoring_endpoint, "https://")
    error_message = "monitoring_endpoint is empty or an https:// address."
  }
}
