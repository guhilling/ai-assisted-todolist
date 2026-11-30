package fcm

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync"
	"testing"
	"time"

	"golang.org/x/oauth2"
	"golang.org/x/oauth2/google/externalaccount"

	"github.com/guhilling/ai-assisted-todolist/serverless/internal/push"
)

const (
	token          = "fcm-token:APA91b"
	audience       = "//iam.googleapis.com/projects/123456/locations/global/workloadIdentityPools/aws/providers/taskfest-qa"
	serviceAccount = "push-sender@taskfest-qa.iam.gserviceaccount.com"
)

var message = push.Message{Title: "TaskFest", Body: "Done: Buy milk", CollapseID: "task-7", TaskID: "7"}

// received is one request a fake Google got.
type received struct {
	path   string
	header http.Header
	body   []byte
}

// fakeGoogle is FCM's HTTP v1 API, Google's STS and IAM's credentials API in one server, which
// records what it gets and answers a send with status and body.
type fakeGoogle struct {
	mu     sync.Mutex
	got    map[string][]received
	status int
	answer string
	server *httptest.Server
}

func newFakeGoogle(t *testing.T) *fakeGoogle {
	f := &fakeGoogle{got: map[string][]received{}, status: http.StatusOK}
	f.server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		f.mu.Lock()
		defer f.mu.Unlock()
		f.got[r.URL.Path] = append(f.got[r.URL.Path], received{r.URL.Path, r.Header.Clone(), body})
		w.Header().Set("Content-Type", "application/json")
		switch {
		case r.URL.Path == "/sts/v1/token":
			_, _ = io.WriteString(w, `{"access_token":"federated","issued_token_type":"urn:ietf:params:oauth:token-type:access_token","token_type":"Bearer","expires_in":3600}`)
		case strings.HasPrefix(r.URL.Path, "/iam/"):
			_, _ = io.WriteString(w, `{"accessToken":"impersonated","expireTime":"`+time.Now().Add(time.Hour).UTC().Format(time.RFC3339)+`"}`)
		default:
			w.WriteHeader(f.status)
			_, _ = io.WriteString(w, f.answer)
		}
	}))
	t.Cleanup(f.server.Close)
	return f
}

func (f *fakeGoogle) requests(path string) []received {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.got[path]
}

// staticToken is a Google access token that never expires.
var staticToken = oauth2.StaticTokenSource(&oauth2.Token{AccessToken: "google-token", TokenType: "Bearer"})

// clientFor is a client of f for the project taskfest-qa, with tokens.
func clientFor(f *fakeGoogle, tokens oauth2.TokenSource) *Client {
	c := New(context.Background(), "taskfest-qa", tokens)
	c.base = f.server.URL
	return c
}

func TestAPushIsANotificationForTheProjectsApp(t *testing.T) {
	f := newFakeGoogle(t)

	if err := clientFor(f, staticToken).Send(context.Background(), token, message); err != nil {
		t.Fatal(err)
	}

	got := f.requests("/v1/projects/taskfest-qa/messages:send")
	if len(got) != 1 {
		t.Fatalf("%v", f.got)
	}
	if got[0].header.Get("Authorization") != "Bearer google-token" {
		t.Errorf("authorization %q", got[0].header.Get("Authorization"))
	}
	var body map[string]any
	if err := json.Unmarshal(got[0].body, &body); err != nil {
		t.Fatal(err)
	}
	// A later push for the same task replaces the one still showing: collapse key and tag.
	want := `{"message":{"android":{"collapse_key":"task-7","notification":{"tag":"task-7"}},` +
		`"data":{"taskId":"7"},"notification":{"body":"Done: Buy milk","title":"TaskFest"},"token":"fcm-token:APA91b"}}`
	if b, _ := json.Marshal(body); string(b) != want {
		t.Errorf("body %s\nwant %s", b, want)
	}
}

func TestATokenFCMNoLongerKnowsIsGone(t *testing.T) {
	for name, c := range map[string]struct {
		status int
		answer string
		gone   bool
	}{
		"unregistered":  {http.StatusNotFound, `{"error":{"code":404,"message":"Requested entity was not found.","status":"NOT_FOUND","details":[{"@type":"type.googleapis.com/google.firebase.fcm.v1.FcmError","errorCode":"UNREGISTERED"}]}}`, true},
		"not a token":   {http.StatusBadRequest, `{"error":{"code":400,"message":"The registration token is not a valid FCM registration token","status":"INVALID_ARGUMENT","details":[{"@type":"type.googleapis.com/google.firebase.fcm.v1.FcmError","errorCode":"INVALID_ARGUMENT"},{"@type":"type.googleapis.com/google.rpc.BadRequest","fieldViolations":[{"field":"message.token","description":"Invalid registration token"}]}]}}`, true},
		"another field": {http.StatusBadRequest, `{"error":{"code":400,"message":"Invalid value","status":"INVALID_ARGUMENT","details":[{"@type":"type.googleapis.com/google.firebase.fcm.v1.FcmError","errorCode":"INVALID_ARGUMENT"},{"@type":"type.googleapis.com/google.rpc.BadRequest","fieldViolations":[{"field":"message.android.collapse_key","description":"Invalid"}]}]}}`, false},
		"quota":         {http.StatusTooManyRequests, `{"error":{"code":429,"status":"RESOURCE_EXHAUSTED","details":[{"@type":"type.googleapis.com/google.firebase.fcm.v1.FcmError","errorCode":"QUOTA_EXCEEDED"}]}}`, false},
		"down":          {http.StatusServiceUnavailable, `{"error":{"code":503,"status":"UNAVAILABLE"}}`, false},
		"no JSON":       {http.StatusBadGateway, `<html>`, false},
	} {
		f := newFakeGoogle(t)
		f.status, f.answer = c.status, c.answer

		err := clientFor(f, staticToken).Send(context.Background(), token, message)

		if err == nil || errors.Is(err, push.ErrGone) != c.gone {
			t.Errorf("%s: %v; want gone %v", name, err, c.gone)
		}
		if err != nil && strings.Contains(err.Error(), token) {
			t.Errorf("%s: %v carries the token", name, err)
		}
	}
}

// awsCredentials are made-up AWS credentials, as the Lambda's role would supply them.
type awsCredentials struct{}

func (awsCredentials) AwsRegion(context.Context, externalaccount.SupplierOptions) (string, error) {
	return "eu-central-1", nil
}

func (awsCredentials) AwsSecurityCredentials(context.Context, externalaccount.SupplierOptions) (*externalaccount.AwsSecurityCredentials, error) {
	return &externalaccount.AwsSecurityCredentials{AccessKeyID: "AKIDEXAMPLE", SecretAccessKey: "made-up",
		SessionToken: "session"}, nil
}

func TestTheGoogleTokenIsTradedForTheFunctionsAWSCredentials(t *testing.T) {
	// Workload Identity Federation: no key of Google's anywhere, only the role's credentials,
	// signed into a request Google's STS makes to AWS's to learn who sent it.
	f := newFakeGoogle(t)
	tokens, err := tokenSource(context.Background(), audience, serviceAccount, awsCredentials{},
		f.server.URL+"/sts/v1/token", f.server.URL+"/iam/")
	if err != nil {
		t.Fatal(err)
	}

	if err := clientFor(f, tokens).Send(context.Background(), token, message); err != nil {
		t.Fatal(err)
	}

	sts := f.requests("/sts/v1/token")
	if len(sts) != 1 {
		t.Fatalf("STS asked %d times", len(sts))
	}
	form, _ := url.ParseQuery(string(sts[0].body))
	if form.Get("audience") != audience || form.Get("subject_token_type") != "urn:ietf:params:aws:token-type:aws4_request" {
		t.Errorf("STS got %v", form)
	}
	subject, _ := url.QueryUnescape(form.Get("subject_token"))
	var signed struct {
		URL     string `json:"url"`
		Headers []struct{ Key, Value string }
	}
	if err := json.Unmarshal([]byte(subject), &signed); err != nil {
		t.Fatalf("subject token %q: %v", subject, err)
	}
	headers := map[string]string{}
	for _, h := range signed.Headers {
		headers[strings.ToLower(h.Key)] = h.Value
	}
	if !strings.Contains(signed.URL, "sts.eu-central-1.amazonaws.com") ||
		!strings.HasPrefix(headers["authorization"], "AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/") ||
		headers["x-goog-cloud-target-resource"] != audience || headers["x-amz-security-token"] != "session" {
		t.Errorf("subject token %s", subject)
	}
	iam := f.requests("/iam/" + serviceAccount + ":generateAccessToken")
	if len(iam) != 1 || iam[0].header.Get("Authorization") != "Bearer federated" ||
		!strings.Contains(string(iam[0].body), "https://www.googleapis.com/auth/firebase.messaging") {
		t.Errorf("IAM got %+v", iam)
	}
	sent := f.requests("/v1/projects/taskfest-qa/messages:send")
	if len(sent) != 1 || sent[0].header.Get("Authorization") != "Bearer impersonated" {
		t.Errorf("FCM got %+v", sent)
	}
}

func TestTheGoogleTokenIsReusedWhileItLasts(t *testing.T) {
	f := newFakeGoogle(t)
	tokens, err := tokenSource(context.Background(), audience, serviceAccount, awsCredentials{},
		f.server.URL+"/sts/v1/token", f.server.URL+"/iam/")
	if err != nil {
		t.Fatal(err)
	}
	c := clientFor(f, tokens)

	for range 3 {
		if err := c.Send(context.Background(), token, message); err != nil {
			t.Fatal(err)
		}
	}

	if n := len(f.requests("/sts/v1/token")); n != 1 {
		t.Errorf("STS asked %d times", n)
	}
}
