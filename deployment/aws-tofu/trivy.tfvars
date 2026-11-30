# Read by the Trivy scan only, never by an apply.
#
# qa's test accounts (test-sign-in.tf) are off by default, so a scan with the defaults would
# evaluate every one of their resources to zero instances and check none of them.
test_sign_in = true

# Push notifications (push.tf) are off until their ids are given, so the APNs key's secret, the
# platforms' settings and the API's leave to invoke push are scanned with placeholders.
push_notifications = {
  apns_key_id            = "APNSKEY000"
  apns_team_id           = "TEAM000000"
  fcm_project_id         = "example-project"
  google_project_number  = "000000000000"
  google_pool_id         = "example-pool"
  google_provider_id     = "example-provider"
  google_service_account = "push@example.com"
  ios_offered            = true
  android_offered        = true
}
