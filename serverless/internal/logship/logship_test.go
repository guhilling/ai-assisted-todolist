package logship

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"regexp"
	"strings"
	"testing"
	"time"
)

var at = time.Date(2026, 11, 13, 18, 30, 0, 0, time.UTC)

func event(message string) Line {
	return Line{Timestamp: at.UnixMilli(), Message: message}
}

func one(t *testing.T, group, message string) Record {
	t.Helper()
	records := Convert("qa", group, []Line{event(message)})
	if len(records) != 1 {
		t.Fatalf("%d records from %q", len(records), message)
	}
	return records[0]
}

func TestEachRecordIsLabelledWithTheProjectTheEnvironmentAndWhereItCameFrom(t *testing.T) {
	for group, source := range map[string]string{
		"/aws/lambda/taskfest-qa-api":     "api",
		"/aws/lambda/taskfest-qa-streams": "streams",
		"/aws/apigateway/taskfest-qa-api": "api-access",
	} {
		r := one(t, group, "plain words")
		if r["project"] != "taskfest" || r["env"] != "qa" || r["source"] != source {
			t.Errorf("%s: %v", group, r)
		}
		// An access line that is no JSON goes without its text (Gunnar, #799).
		want := "plain words"
		if source == "api-access" {
			want = unreadableAccessLine
		}
		if r["_time"] != "2026-11-13T18:30:00Z" || r["_msg"] != want {
			t.Errorf("%s: %v", group, r)
		}
	}
}

func TestAJSONLogLineKeepsItsFieldsAndItsMessage(t *testing.T) {
	r := one(t, "/aws/lambda/taskfest-qa-api",
		`{"time":"2026-11-13T18:29:59Z","level":"WARN","msg":"asking Gravatar failed","error":"timeout"}`+"\n")
	if r["_msg"] != "asking Gravatar failed" || r["level"] != "WARN" || r["error"] != "timeout" {
		t.Errorf("%v", r)
	}
	if _, kept := r["time"]; kept {
		t.Errorf("the line's own time is kept beside _time: %v", r)
	}
}

// A device's installation id stays in CloudWatch: the push function names each device it sends to
// by it, and the privacy texts do not name it among what goes to the monitoring server (#794).
func TestAnInstallationIdIsNotSent(t *testing.T) {
	r := one(t, "/aws/lambda/taskfest-qa-push",
		`{"level":"INFO","msg":"a push was sent","task":"01JC8Z","installation":"675b2ded","platform":"ios"}`)
	if v, kept := r["installation"]; kept {
		t.Errorf("installation sent: %v", v)
	}
	if r["_msg"] != "a push was sent" || r["task"] != "01JC8Z" || r["platform"] != "ios" {
		t.Errorf("%v", r)
	}
}

// Nor through another function's line, nor in the message of a line that has no msg of its own,
// which would otherwise be the line as it was.
func TestAnInstallationIdIsNotSentFromAnySourceNorInTheMessage(t *testing.T) {
	for group, message := range map[string]string{
		"/aws/lambda/taskfest-qa-api":  `{"level":"INFO","msg":"a device was registered","installation":"675b2ded"}`,
		"/aws/lambda/taskfest-qa-push": `{"level":"INFO","task":"01JC8Z","installation":"675b2ded"}`,
	} {
		r := one(t, group, message)
		if v, kept := r["installation"]; kept {
			t.Errorf("%s: installation sent: %v", group, v)
		}
		if strings.Contains(fmt.Sprint(r), "675b2ded") {
			t.Errorf("%s: the installation id is in %v", group, r)
		}
	}
}

// Leaving the installation out changes nothing else of such a message: a number keeps its digits,
// which a float64 would round (CodeRabbit on #796).
func TestAMessageWithoutTheInstallationKeepsItsNumbersExact(t *testing.T) {
	r := one(t, "/aws/lambda/taskfest-qa-push", `{"installation":"675b2ded","sequence":9007199254740993}`)
	if r["_msg"] != `{"sequence":9007199254740993}` {
		t.Errorf("_msg: %v", r["_msg"])
	}
}

// An access line that is no JSON, as API Gateway writes when an error message breaks its quoting,
// goes without its text (Gunnar, #799), and so without a device's installation id in its path.
func TestAnAccessLineThatIsNoJSONHidesADevicesInstallationId(t *testing.T) {
	r := one(t, "/aws/apigateway/taskfest-qa-api",
		`{"requestId":"r1","method":"PUT","path":"/api/devices/675b2ded-1c4e","status":"502","error":"say "no""}`)
	if strings.Contains(fmt.Sprint(r), "675b2ded") || r["_msg"] != unreadableAccessLine {
		t.Errorf("%v", r)
	}
}

func TestAJSONLineCannotOverwriteTheLabels(t *testing.T) {
	r := one(t, "/aws/lambda/taskfest-qa-api", `{"msg":"m","env":"prod","source":"x","project":"y"}`)
	if r["env"] != "qa" || r["source"] != "api" || r["project"] != "taskfest" {
		t.Errorf("%v", r)
	}
}

func TestTheAccessLogBecomesARouteAStatusAndALatency(t *testing.T) {
	r := one(t, "/aws/apigateway/taskfest-qa-api",
		`{"requestId":"r1","time":"13/Nov/2026:18:30:00 +0000","method":"PUT",`+
			`"path":"/api/tasks/01JC8Z/attachments/9f1c/confirm","status":"200","latency":"42","error":"-"}`)
	want := Record{"route": "/api/tasks/{id}/attachments/{id}/confirm", "method": "PUT", "status": "200",
		"latencyMs": 42, "apiRequestId": "r1", "_msg": "PUT /api/tasks/{id}/attachments/{id}/confirm 200"}
	for k, v := range want {
		if r[k] != v {
			t.Errorf("%s: %v, not %v", k, r[k], v)
		}
	}
	for _, k := range []string{"path", "error", "time", "latency", "requestId"} {
		if _, kept := r[k]; kept {
			t.Errorf("%s kept: %v", k, r)
		}
	}
}

// The access log names the Lambda invocation behind a request, whose REPORT line says whether it
// started cold: the dashboards join the two by it (#788).
func TestTheAccessLogKeepsTheLambdaRequestIdOfItsInvocation(t *testing.T) {
	r := one(t, "/aws/apigateway/taskfest-qa-api",
		`{"requestId":"r1","lambdaRequestId":"l1","method":"GET","path":"/api/tasks","status":"200","latency":"42"}`)
	if r["lambdaRequestId"] != "l1" {
		t.Errorf("lambdaRequestId: %v, not l1", r["lambdaRequestId"])
	}
}

// A request that never reached Lambda, one API Gateway throttled say, has "-" there, which names
// no invocation.
func TestARequestThatReachedNoInvocationHasNoLambdaRequestId(t *testing.T) {
	r := one(t, "/aws/apigateway/taskfest-qa-api",
		`{"requestId":"r1","lambdaRequestId":"-","method":"GET","path":"/api/tasks","status":"429","latency":"0"}`)
	if v, kept := r["lambdaRequestId"]; kept {
		t.Errorf("lambdaRequestId kept: %v", v)
	}
}

// Until the access log's format names the invocation, its lines have no such key, and get no
// such field.
func TestAnAccessLineWithoutTheInvocationHasNoLambdaRequestId(t *testing.T) {
	r := one(t, "/aws/apigateway/taskfest-qa-api",
		`{"requestId":"r1","method":"GET","path":"/api/tasks","status":"200","latency":"42"}`)
	if v, kept := r["lambdaRequestId"]; kept {
		t.Errorf("lambdaRequestId kept: %v", v)
	}
}

// The REPORT line names its invocation as the access log does, so the two are joined by one
// field name (#788).
func TestAReportLineNamesItsInvocationAsTheAccessLogDoes(t *testing.T) {
	r := one(t, "/aws/lambda/taskfest-qa-api", "REPORT RequestId: r2\tDuration: 12.34 ms\t"+
		"Billed Duration: 13 ms\tMemory Size: 512 MB\tMax Memory Used: 40 MB\t\n")
	if r["lambdaRequestId"] != "r2" {
		t.Errorf("lambdaRequestId: %v, not r2", r["lambdaRequestId"])
	}
	// Only under that name, and not as API Gateway's id for the request, apiRequestId.
	for _, k := range []string{"requestId", "apiRequestId"} {
		if _, ok := r[k]; ok {
			t.Errorf("%s: %v, where the invocation is lambdaRequestId", k, r[k])
		}
	}
}

func TestARouteKeepsItsWordsAndHidesItsIds(t *testing.T) {
	for path, route := range map[string]string{
		"/api/tasks":                                 "/api/tasks",
		"/api/tasks/drafts":                          "/api/tasks/drafts",
		"/api/tasks/drafts/abc/add":                  "/api/tasks/drafts/{id}/add",
		"/api/tasks/12/attachments/links":            "/api/tasks/{id}/attachments/links",
		"/api/tasks/12/attachments/x/thumbnail-link": "/api/tasks/{id}/attachments/{id}/thumbnail-link",
		"/api/auth/login/google":                     "/api/auth/login/google",
		"/api/tasks/12/":                             "/api/tasks/{id}",
	} {
		if got := Route(path); got != route {
			t.Errorf("%s: %s, not %s", path, got, route)
		}
	}
}

// Every path of the API contract becomes its route with its ids as {id}, so a path added to the
// contract with an id that Route does not know fails here, as /api/devices/{installationId} would
// have (#790). A login's provider is a word, such as google, and stays.
func TestEveryPathOfTheContractHidesItsIds(t *testing.T) {
	b, err := os.ReadFile("../../../doc/api/openapi.json")
	if err != nil {
		t.Fatal(err)
	}
	var contract struct {
		Paths map[string]any `json:"paths"`
	}
	if err := json.Unmarshal(b, &contract); err != nil {
		t.Fatal(err)
	}
	param := regexp.MustCompile(`\{[^}]+\}`)
	for template := range contract.Paths {
		path := param.ReplaceAllStringFunc(template, func(p string) string {
			if p == "{provider}" {
				return "google"
			}
			return "01JC8Z-9f1c"
		})
		route := param.ReplaceAllString(strings.ReplaceAll(template, "{provider}", "google"), "{id}")
		if got := Route(path); got != route {
			t.Errorf("%s: %s, not %s", template, got, route)
		}
	}
}

// A path the contract does not have, as a scanner sends, becomes one route rather than a route of
// its own, with text anyone can choose (#799). CloudWatch keeps the path.
func TestAPathOutsideTheContractIsOther(t *testing.T) {
	for _, path := range []string{
		"/", "/wp-login.php", "/.env", "/api", "/api/tasks/12/x", "/api/devices/1/2", "/API/TASKS",
		"/api/auth/login/Admin", "/api/auth/login/a/b", "/api/auth/login/x%2f..",
	} {
		if got := Route(path); got != "other" {
			t.Errorf("%s: %s, not other", path, got)
		}
	}
}

// The access line's message names the route too, so a path outside the contract stays out of it.
func TestAnAccessLineOutsideTheContractSaysOther(t *testing.T) {
	r := one(t, "/aws/apigateway/taskfest-qa-api",
		`{"requestId":"r1","method":"GET","path":"/wp-login.php","status":"404","latency":"3"}`)
	if r["route"] != "other" || r["_msg"] != "GET other 404" {
		t.Errorf("%v", r)
	}
}

// A sign-in with a provider the deployment does not have is answered 404: its word is a scanner's,
// not a provider's id, so it is other too (#799).
func TestASignInWithAnUnknownProviderIsOther(t *testing.T) {
	for path, want := range map[string]string{
		`"path":"/api/auth/login/google","status":"302"`: "/api/auth/login/google",
		`"path":"/api/auth/login/admin","status":"404"`:  "other",
	} {
		r := one(t, "/aws/apigateway/taskfest-qa-api", `{"requestId":"r1","method":"GET",`+path+`,"latency":"2"}`)
		if r["route"] != want {
			t.Errorf("%s: %v, not %s", path, r["route"], want)
		}
	}
}

// The sign-in callbacks, which the API serves beside the contract since only a provider calls
// them, keep their routes, and their provider as a sign-in does (CodeRabbit on #800).
func TestASignInCallbackKeepsItsRoute(t *testing.T) {
	long := "provider-" + strings.Repeat("x", 55)
	for path, want := range map[string]string{
		`"path":"/api/auth/callback","status":"302"`:            "/api/auth/callback",
		`"path":"/api/auth/callback/apple","status":"303"`:      "/api/auth/callback/apple",
		`"path":"/api/auth/callback/admin","status":"404"`:      "other",
		`"path":"/api/auth/login/` + long + `","status":"302"`:  "/api/auth/login/" + long,
		`"path":"/api/auth/login/` + long + `x","status":"302"`: "other",
	} {
		r := one(t, "/aws/apigateway/taskfest-qa-api", `{"requestId":"r1","method":"GET",`+path+`,"latency":"2"}`)
		if r["route"] != want {
			t.Errorf("%s: %v, not %s", path, r["route"], want)
		}
	}
}

func TestAReportLineBecomesTheInvocationsFigures(t *testing.T) {
	r := one(t, "/aws/lambda/taskfest-qa-api", "REPORT RequestId: r2\tDuration: 12.34 ms\t"+
		"Billed Duration: 13 ms\tMemory Size: 512 MB\tMax Memory Used: 40 MB\tInit Duration: 80.5 ms\t\n")
	want := Record{"durationMs": 12.34, "billedDurationMs": 13.0, "memorySizeMB": 512.0,
		"maxMemoryUsedMB": 40.0, "initDurationMs": 80.5, "_msg": "REPORT"}
	for k, v := range want {
		if r[k] != v {
			t.Errorf("%s: %v (%T), not %v", k, r[k], r[k], v)
		}
	}
}

func TestAReportLineSaysWhenAnInvocationDidNotEndWell(t *testing.T) {
	r := one(t, "/aws/lambda/taskfest-qa-api", "REPORT RequestId: r4\tDuration: 30000.00 ms\t"+
		"Billed Duration: 30000 ms\tMemory Size: 512 MB\tMax Memory Used: 60 MB\tStatus: timeout\n")
	if r["invocationStatus"] != "timeout" || r["durationMs"] != 30000.0 {
		t.Errorf("%v", r)
	}
}

func TestStartEndAndInitLinesAreLeftOut(t *testing.T) {
	records := Convert("qa", "/aws/lambda/taskfest-qa-api", []Line{
		event("START RequestId: r3 Version: 4\n"),
		event("END RequestId: r3\n"),
		event("INIT_START Runtime Version: provided:al2023.v100\tRuntime Version ARN: x\n"),
	})
	if len(records) != 0 {
		t.Errorf("%v", records)
	}
}

func TestLinesAreOneJSONObjectEach(t *testing.T) {
	body, err := Lines([]Record{{"_msg": "a"}, {"_msg": "b"}})
	if err != nil {
		t.Fatal(err)
	}
	lines := strings.Split(strings.TrimSuffix(string(body), "\n"), "\n")
	if len(lines) != 2 || !json.Valid([]byte(lines[0])) || !json.Valid([]byte(lines[1])) {
		t.Errorf("%q", body)
	}
}

func TestSendPostsToVictoriaLogsWithItsStreamFieldsAndBasicAuth(t *testing.T) {
	var got *http.Request
	var body string
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		got = r
		b, _ := io.ReadAll(r.Body)
		body = string(b)
	}))
	defer server.Close()
	s := Sender{Client: server.Client(), Endpoint: server.URL + "/", User: "taskfest-qa", Password: "pw"}
	if err := s.Send(context.Background(), []byte("{}\n")); err != nil {
		t.Fatal(err)
	}
	user, password, ok := got.BasicAuth()
	if !ok || user != "taskfest-qa" || password != "pw" {
		t.Errorf("auth %q %q %v", user, password, ok)
	}
	q := got.URL.Query()
	if got.Method != http.MethodPost || got.URL.Path != "/insert/jsonline" ||
		q.Get("_stream_fields") != "project,env,source" || q.Get("_time_field") != "_time" ||
		q.Get("_msg_field") != "_msg" || body != "{}\n" {
		t.Errorf("%s %s %q", got.Method, got.URL, body)
	}
}

func TestSendFailsWhenVictoriaLogsRefuses(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusUnauthorized)
	}))
	defer server.Close()
	s := Sender{Client: server.Client(), Endpoint: server.URL, User: "u", Password: "p"}
	if err := s.Send(context.Background(), []byte("{}\n")); err == nil {
		t.Error("a 401 was taken")
	}
}
