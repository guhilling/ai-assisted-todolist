# The whole difference between this environment and the other one. Literally: every other
# file in this directory is byte-identical to its counterpart, and
# check-environments-match.py fails the build if that stops being true.

region      = "eu-central-1"
project     = "taskfest"
environment = "qa"

log_retention_days = 30

hostname = "taskfest-qa.cloud.hilling.de"

# Created by hand in the Google console, in qa's own Google project, kept in Testing for its
# test users (doc/decisions/authentication.md); not a secret. The client secret is in Secrets
# Manager.
google_client_id = "991424339063-auqt7m5oru8up2if8dus2s2372oris98.apps.googleusercontent.com"

# The iOS app's Google client (#280), created by hand in the Google console like the web client;
# not a secret. doc/mobile/sign-in.md says how it is made.
google_ios_client_id = "991424339063-gc2t5erjcsj2om3n26r8b81mtfleujmo.apps.googleusercontent.com"

# The Cognito test accounts the live tests sign in with (#190). qa only.
test_sign_in = true

# The Go backend's own table; a restored one's name only after a switch to it (serverless.md).
# Restored from an on-demand backup on 2026-11-13, as the trial of the procedure (#553).
table_name = "taskfest-qa-data-restored-2026-11-13"

# qa restores from an on-demand backup when it must; prod keeps point-in-time recovery (#553).
table_point_in_time_recovery = false

# The Go backend's logs also go to the shared monitoring server (#508), with the password in
# /taskfest/qa/monitoring-password (doc/deployment/observability.md, "The monitoring server").
monitoring_endpoint = "https://monitoring.cloud.hilling.de"

# Push notifications (#277), none of it a secret; each platform off until Gunnar has made what it
# needs by hand (doc/deployment/names-and-certificates.md, "Push notifications"). apns_key_id and
# apns_team_id: this environment's APNs key (.p8), made at Apple on 2026-11-30, whose key id created
# the secret taskfest-qa-apns-key; Gunnar put the key in by hand on 2026-12-02. fcm_project_id: the
# Firebase project of this environment's Google project; google_project_number, google_pool_id and
# google_provider_id: that project's number, its workload identity pool and the pool's AWS provider;
# google_service_account: the email of the service account that may send; Google's side made by
# Gunnar on 2026-12-02. ios_offered = true only once the key is in; android_offered once Google's
# side is made. Each platform switches on and off on its own.
push_notifications = {
  apns_key_id            = "CN5CB2XF43"
  apns_team_id           = "542L2847U2"
  fcm_project_id         = "taskfest-qa"
  google_project_number  = "991424339063"
  google_pool_id         = "taskfest-aws"
  google_provider_id     = "taskfest-qa-push"
  google_service_account = "push-606@taskfest-qa.iam.gserviceaccount.com"
  ios_offered            = true
  android_offered        = true
}
