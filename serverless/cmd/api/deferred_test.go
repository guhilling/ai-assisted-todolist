package main

import (
	"reflect"
	"testing"

	"github.com/guhilling/ai-assisted-todolist/serverless/internal/secrets"
)

// Sign-in asks for each provider's secret settings; one it never asks for would be read by
// nothing, where the start used to read every secret and hand it on (#801). The start names it.
func TestADeferredSecretNothingAsksForIsNamed(t *testing.T) {
	_, deferred, err := secrets.Defer([]string{
		"TASKFEST_OIDC_GOOGLE_CLIENT_SECRET_ARN=arn:google", "TASKFEST_OTHER_SECRET_ARN=arn:other",
	}, nil)
	if err != nil {
		t.Fatal(err)
	}
	lookup, unasked := claimed(deferred)

	if lookup("TASKFEST_OIDC_GOOGLE_CLIENT_SECRET") == nil {
		t.Error("the Google client secret is not handed out")
	}
	if lookup("TASKFEST_OIDC_APPLE_CLIENT_SECRET") != nil {
		t.Error("a setting without a secret must be nil, not a nil *Secret in an interface")
	}
	if got := unasked(); !reflect.DeepEqual(got, []string{"TASKFEST_OTHER_SECRET_ARN"}) {
		t.Errorf("unasked %v", got)
	}
}
