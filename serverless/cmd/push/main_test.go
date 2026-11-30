package main

import (
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/x509"
	"encoding/pem"
	"testing"

	"github.com/aws/aws-sdk-go-v2/credentials"
	"golang.org/x/oauth2/google/externalaccount"

	"github.com/guhilling/ai-assisted-todolist/serverless/internal/device"
	"github.com/guhilling/ai-assisted-todolist/serverless/internal/push"
)

func TestGoogleIsHandedTheFunctionsOwnAWSCredentials(t *testing.T) {
	s := awsSupplier{creds: credentials.NewStaticCredentialsProvider("AKIDEXAMPLE", "made-up", "session"),
		region: "eu-central-1"}

	region, err := s.AwsRegion(context.Background(), externalaccount.SupplierOptions{})
	if err != nil || region != "eu-central-1" {
		t.Errorf("%q, %v", region, err)
	}
	got, err := s.AwsSecurityCredentials(context.Background(), externalaccount.SupplierOptions{})
	if err != nil {
		t.Fatal(err)
	}
	if *got != (externalaccount.AwsSecurityCredentials{AccessKeyID: "AKIDEXAMPLE", SecretAccessKey: "made-up",
		SessionToken: "session"}) {
		t.Errorf("%+v", got)
	}
}

func TestARegionIsNeeded(t *testing.T) {
	s := awsSupplier{creds: credentials.NewStaticCredentialsProvider("AKIDEXAMPLE", "made-up", "")}

	if _, err := s.AwsRegion(context.Background(), externalaccount.SupplierOptions{}); err == nil {
		t.Error("no error")
	}
}

// throwawayP8 is a P-256 key made for the test, as Apple's .p8 file holds one.
func throwawayP8(t *testing.T) string {
	t.Helper()
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	der, err := x509.MarshalPKCS8PrivateKey(key)
	if err != nil {
		t.Fatal(err)
	}
	return string(pem.EncodeToMemory(&pem.Block{Type: "PRIVATE KEY", Bytes: der}))
}

func settingsOf(m map[string]string) func(string) string {
	return func(k string) string { return m[k] }
}

func TestEachPlatformIsSentToWhereItsSettingsAreComplete(t *testing.T) {
	apnsSettings := map[string]string{"TASKFEST_APNS_KEY_SECRET": throwawayP8(t), "TASKFEST_APNS_KEY_ID": "KEY1234567",
		"TASKFEST_APNS_TEAM_ID": "TEAM123456", "TASKFEST_APNS_TOPIC": "de.hilling.taskfest.qa"}
	fcmSettings := map[string]string{"TASKFEST_FCM_PROJECT_ID": "taskfest-qa",
		"TASKFEST_GOOGLE_WIF_AUDIENCE":    "//iam.googleapis.com/projects/123456/locations/global/workloadIdentityPools/aws/providers/qa",
		"TASKFEST_GOOGLE_SERVICE_ACCOUNT": "push-sender@taskfest-qa.iam.gserviceaccount.com"}
	both := map[string]string{}
	for k, v := range apnsSettings {
		both[k] = v
	}
	for k, v := range fcmSettings {
		both[k] = v
	}
	aws := awsSupplier{creds: credentials.NewStaticCredentialsProvider("AKIDEXAMPLE", "made-up", ""), region: "eu-central-1"}

	for name, c := range map[string]struct {
		settings map[string]string
		want     []device.Platform
	}{
		"none":      {map[string]string{}, nil},
		"APNs only": {apnsSettings, []device.Platform{device.IOS}},
		"FCM only":  {fcmSettings, []device.Platform{device.Android}},
		"both":      {both, []device.Platform{device.IOS, device.Android}},
	} {
		got, err := senders(context.Background(), settingsOf(c.settings), aws)
		if err != nil {
			t.Errorf("%s: %v", name, err)
			continue
		}
		if len(got) != len(c.want) {
			t.Errorf("%s: %v; want %v", name, got, c.want)
		}
		for _, p := range c.want {
			if got[p] == nil {
				t.Errorf("%s: no sender for %s", name, p)
			}
		}
	}
}

func TestSettingsGivenInPartFailTheStart(t *testing.T) {
	// One forgotten setting would skip a platform without a word.
	aws := awsSupplier{creds: credentials.NewStaticCredentialsProvider("AKIDEXAMPLE", "made-up", ""), region: "eu-central-1"}
	for name, settings := range map[string]map[string]string{
		"APNs without its topic":          {"TASKFEST_APNS_KEY_SECRET": throwawayP8(t), "TASKFEST_APNS_KEY_ID": "K", "TASKFEST_APNS_TEAM_ID": "T"},
		"APNs with a key that is none":    {"TASKFEST_APNS_KEY_SECRET": "no key", "TASKFEST_APNS_KEY_ID": "K", "TASKFEST_APNS_TEAM_ID": "T", "TASKFEST_APNS_TOPIC": "de.hilling.taskfest"},
		"FCM without its service account": {"TASKFEST_FCM_PROJECT_ID": "taskfest-qa", "TASKFEST_GOOGLE_WIF_AUDIENCE": "//iam.googleapis.com/x"},
	} {
		if _, err := senders(context.Background(), settingsOf(settings), aws); err == nil {
			t.Errorf("%s: started", name)
		}
	}
}

// memPusher records the events it is handed.
type memPusher struct{ pushed []push.Event }

func (m *memPusher) Push(_ context.Context, e push.Event) error {
	m.pushed = append(m.pushed, e)
	return nil
}

func TestAnEventThatNamesNoTaskIsDroppedRatherThanTriedAgain(t *testing.T) {
	p := &memPusher{}
	for _, e := range []push.Event{
		{Change: push.Change{TaskID: 7, Kind: push.Added, Description: "Buy milk"}},
		{Owner: "USER#abc", Change: push.Change{Kind: push.Added, Description: "Buy milk"}},
		{Owner: "USER#abc", Change: push.Change{TaskID: 7, Kind: "EATEN", Description: "Buy milk"}},
	} {
		if err := handle(context.Background(), p, e); err != nil {
			t.Errorf("%+v: %v", e, err)
		}
	}
	good := push.Event{Owner: "USER#abc", Change: push.Change{TaskID: 7, Kind: push.Added, Description: "Buy milk"}}
	if err := handle(context.Background(), p, good); err != nil {
		t.Fatal(err)
	}

	if len(p.pushed) != 1 || p.pushed[0] != good {
		t.Errorf("pushed %+v", p.pushed)
	}
}
