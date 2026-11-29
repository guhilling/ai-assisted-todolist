# The whole difference between this environment and the other one. Literally: every other
# file in this directory is byte-identical to its counterpart, and
# check-environments-match.py fails the build if that stops being true.

region      = "eu-central-1"
project     = "taskfest"
environment = "prod"

log_retention_days = 90

hostname = "taskfest.cloud.hilling.de"

# Created by hand in the Google console, in prod's Google project, which is published; not a
# secret. The client secret is in Secrets Manager.
google_client_id = "284066835041-jfetldf4tlh0hei4c54rdch0c0jn8qdk.apps.googleusercontent.com"

# The iOS app's Google client (#280), created by hand in the Google console like the web client;
# not a secret. doc/mobile/sign-in.md says how it is made.
google_ios_client_id = "284066835041-2jslp8n0p5o0p7c94220urrdo3eag4cr.apps.googleusercontent.com"

# Sign in with Apple (#642), prod only: made by hand at Apple, none of it a secret. The key itself
# is in Secrets Manager, taskfest-prod-apple-signing-key, put in by hand on 2026-11-29; offered
# only since it is there, as an empty key would stop the function's every start
# (names-and-certificates.md). After an apply that changes this, prod's backend is redeployed.
apple_sign_in = {
  services_id = "de.hilling.taskfest.web"
  key_id      = "S8BW4RTJSH"
  team_id     = "542L2847U2"
  offered     = true
}

# No test accounts in prod.
test_sign_in = false

# The Go backend's own table; a restored one's name only after a switch to it (serverless.md).
table_name = ""

# Point-in-time recovery for the Go backend's table, as decided on #553.
table_point_in_time_recovery = true

# The Go backend's logs also go to the shared monitoring server (#508), with the password in
# /taskfest/prod/monitoring-password (doc/deployment/observability.md, "The monitoring server").
monitoring_endpoint = "https://monitoring.cloud.hilling.de"
