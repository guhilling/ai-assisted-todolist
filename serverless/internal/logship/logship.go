// Package logship sends an environment's logs to the shared monitoring server's VictoriaLogs
// (#508), where Perses shows them beside its other workloads. CloudWatch Logs hands each batch of
// the functions' and the HTTP API's log lines to cmd/logship through a subscription filter;
// CloudWatch keeps them as before, for the alarms' metric filters and as the record.
//
// Each line becomes one JSON object for VictoriaLogs' jsonline API, labelled with the project, the
// environment and its source, which are the stream. The Go backend publishes no metrics, so what
// the dashboard draws comes from the lines themselves: the access log's route, status and latency,
// with the invocation that answered, and the figures of each invocation's REPORT line. A route
// names its ids {id}, a device's installation id among them (#790), so the dashboard can group
// requests by it; a path the API does not have is other (#799). The rest of a JSON line is sent as
// it was, the ids of the tasks and attachments some lines name and the sign-in's `user` among it,
// which is why the privacy texts name the server. A device's installation id is not sent: it stays
// in CloudWatch (#794).
package logship

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"
)

// Line is one log line as CloudWatch Logs hands it over: when it was written, in milliseconds
// since the epoch, and what.
type Line struct {
	Timestamp int64
	Message   string
}

// Record is one log line as VictoriaLogs takes it: _time and _msg, and fields beside them.
type Record map[string]any

// labels are the fields that say where a line came from; nothing in the line can overwrite them.
var labels = []string{"project", "env", "source"}

// withheld are the fields of a JSON line that stay in CloudWatch: a device's installation id,
// which the push function names each device by and the privacy texts do not name among what the
// monitoring server receives (#794).
var withheld = []string{"installation"}

// Convert turns one batch of logGroup's lines into records, leaving out the lines that only mark
// an invocation's start and end.
func Convert(env, logGroup string, lines []Line) []Record {
	source := Source(logGroup)
	records := make([]Record, 0, len(lines))
	for _, line := range lines {
		message := strings.TrimRight(line.Message, "\n")
		if noise(message) {
			continue
		}
		var r Record
		switch {
		case source == "api-access":
			r = access(message)
		case strings.HasPrefix(message, "REPORT "):
			r = report(message)
		default:
			r = plain(message)
		}
		r["_time"] = time.UnixMilli(line.Timestamp).UTC().Format(time.RFC3339Nano)
		r["project"], r["env"], r["source"] = "taskfest", env, source
		records = append(records, r)
	}
	return records
}

// Source names a log group by what writes to it: a function by its short name, the HTTP API's
// access log as api-access.
func Source(logGroup string) string {
	if strings.HasPrefix(logGroup, "/aws/apigateway/") {
		return "api-access"
	}
	name := logGroup[strings.LastIndex(logGroup, "/")+1:]
	// taskfest-<env>-<function>
	if parts := strings.SplitN(name, "-", 3); len(parts) == 3 && parts[0] == "taskfest" {
		return parts[2]
	}
	return name
}

func noise(message string) bool {
	return strings.HasPrefix(message, "START RequestId: ") || strings.HasPrefix(message, "END RequestId: ") ||
		strings.HasPrefix(message, "INIT_START ")
}

// plain keeps a JSON line's fields but the withheld ones, its msg as the message, or takes any
// other line as it is.
func plain(message string) Record {
	var fields map[string]any
	if json.Unmarshal([]byte(message), &fields) != nil {
		return Record{"_msg": message}
	}
	r := Record{"_msg": withoutWithheld(message)}
	for _, k := range withheld {
		delete(fields, k)
	}
	for k, v := range fields {
		r[k] = v
	}
	if msg, ok := fields["msg"].(string); ok {
		r["_msg"] = msg
		delete(r, "msg")
	}
	delete(r, "time")
	for _, k := range labels {
		delete(r, k)
	}
	return r
}

// withoutWithheld is a JSON line, which is its message when it has no msg of its own, without the
// withheld fields; the line as it was when it has none of them. Its other values are kept as they
// were written, so a number keeps every digit that a float64 would round.
func withoutWithheld(message string) string {
	var raw map[string]json.RawMessage
	if json.Unmarshal([]byte(message), &raw) != nil {
		return message
	}
	found := false
	for _, k := range withheld {
		if _, ok := raw[k]; ok {
			delete(raw, k)
			found = true
		}
	}
	if !found {
		return message
	}
	b, _ := json.Marshal(raw)
	return string(b)
}

// access is a line of the HTTP API's access log (serverless.tf): the path becomes its route, and
// the latency a number. Its requestId, API Gateway's id for the request, becomes apiRequestId, so
// that no field of that name is confused with the invocation's; lambdaRequestId names the
// invocation that answered, whose REPORT line says whether it started cold (#788).
func access(message string) Record {
	var line struct {
		RequestID       string `json:"requestId"`
		LambdaRequestID string `json:"lambdaRequestId"`
		Method          string `json:"method"`
		Path            string `json:"path"`
		Status          string `json:"status"`
		Latency         string `json:"latency"`
		Error           string `json:"error"`
	}
	if json.Unmarshal([]byte(message), &line) != nil {
		return Record{"_msg": unreadableAccessLine}
	}
	route := Route(line.Path)
	// A provider the deployment does not have is answered 404: the word was a scanner's.
	for _, start := range withProvider {
		if line.Status == "404" && strings.HasPrefix(route, start) {
			route = "other"
		}
	}
	r := Record{"_msg": line.Method + " " + route + " " + line.Status, "apiRequestId": line.RequestID,
		"method": line.Method, "route": route, "status": line.Status}
	if latency, err := strconv.Atoi(line.Latency); err == nil {
		r["latencyMs"] = latency
	}
	// "-" where no invocation answered, as when API Gateway throttled the request itself. When
	// Lambda throttles the function, the line has an id that no REPORT line carries.
	if given(line.LambdaRequestID) {
		r["lambdaRequestId"] = line.LambdaRequestID
	}
	if given(line.Error) {
		r["error"] = line.Error
	}
	return r
}

// unreadableAccessLine is the message of an access line that is no JSON, as API Gateway writes
// when an error message breaks its quoting. Its text stays in CloudWatch (Gunnar, #799): it would
// carry whatever path was asked for, a scanner's or one with a device's installation id (#794).
const unreadableAccessLine = "an access log line that is no JSON; CloudWatch has it"

// given says whether an access log variable has a value: API Gateway writes an empty one as "-".
func given(value string) bool {
	return value != "" && value != "-"
}

// providerID is what a sign-in's provider is named by in its path, a lowercase word of up to 64
// characters, as the contract allows: the deployment configures its providers, so logship cannot
// know them (#799).
var providerID = regexp.MustCompile(`^[a-z][a-z0-9-]{0,63}$`)

// callbacks are the sign-in callbacks, which the API serves beside the contract, since only a
// provider calls them (internal/api/server.go, Routes; auth.MainCallbackPath).
var callbacks = []string{"/api/auth/callback", "/api/auth/callback/{provider}"}

// Route is the contract's path that path requests (templates, generated from doc/api/openapi.json),
// with its ids as {id}: /api/tasks/{id}/attachments/{id}/confirm. A sign-in keeps its provider:
// /api/auth/login/google. A path that is none of the contract's is other, so a scanner's paths
// become one route rather than one each, with text anyone can choose (#799). A trailing slash is
// the route without it (Gunnar, #799): one series for /api/tasks/{id}, whichever was sent.
func Route(path string) string {
	trimmed := strings.TrimSuffix(path, "/")
	segments := strings.Split(trimmed, "/")
	route, best := "other", -1
	for _, template := range append(callbacks, templates...) {
		// As the API's own router does: where two paths match, the one with more fixed words,
		// so /api/tasks/drafts is not a task's id.
		if r, words, ok := match(strings.Split(template, "/"), segments); ok && words > best {
			route, best = r, words
		}
	}
	return route
}

// match says whether segments are a path of template, which route that is, and how many of
// template's segments are fixed words.
func match(template, segments []string) (route string, words int, ok bool) {
	if len(template) != len(segments) {
		return "", 0, false
	}
	named := make([]string, len(template))
	for i, t := range template {
		switch {
		case t == "{provider}" && providerID.MatchString(segments[i]):
			named[i] = segments[i]
		case strings.HasPrefix(t, "{") && t != "{provider}" && segments[i] != "":
			named[i] = "{id}"
		case t == segments[i]:
			named[i] = t
			words++
		default:
			return "", 0, false
		}
	}
	return strings.Join(named, "/"), words, true
}

// withProvider are the starts of the routes that name a sign-in's provider.
var withProvider = []string{"/api/auth/login/", "/api/auth/callback/"}

// reportFields are the figures of a REPORT line, by the name the dashboard uses.
var reportFields = map[string]string{
	"Duration":        "durationMs",
	"Billed Duration": "billedDurationMs",
	"Memory Size":     "memorySizeMB",
	"Max Memory Used": "maxMemoryUsedMB",
	"Init Duration":   "initDurationMs",
}

// reportWords are the REPORT line's fields that are words: how an invocation that did not end
// well ended, such as timeout.
var reportWords = map[string]string{
	"Status":     "invocationStatus",
	"Error Type": "errorType",
}

// report is the line Lambda writes after each invocation: its time, what was billed, its memory,
// and on a cold start how long the start took.
func report(message string) Record {
	r := Record{"_msg": "REPORT"}
	for _, part := range strings.Split(strings.TrimPrefix(message, "REPORT "), "\t") {
		key, value, ok := strings.Cut(part, ": ")
		if !ok {
			continue
		}
		if key == "RequestId" {
			// The invocation's id, on every function's REPORT line, under the name the API's access
			// log gives it, which the dashboards join the two by (#788). The access log's
			// apiRequestId is API Gateway's id for the request.
			r["lambdaRequestId"] = value
			continue
		}
		if name, ok := reportWords[key]; ok {
			r[name] = value
			continue
		}
		name, known := reportFields[key]
		number, _, _ := strings.Cut(value, " ")
		if f, err := strconv.ParseFloat(number, 64); known && err == nil {
			r[name] = f
		}
	}
	return r
}

// Lines is records as VictoriaLogs' jsonline API takes them, one JSON object a line.
func Lines(records []Record) ([]byte, error) {
	var b bytes.Buffer
	enc := json.NewEncoder(&b)
	for _, r := range records {
		if err := enc.Encode(r); err != nil {
			return nil, err
		}
	}
	return b.Bytes(), nil
}

// Sender posts lines to the monitoring server, which takes them only with this sender's password
// (the server's Caddy, guhilling/monitoring).
type Sender struct {
	Client   *http.Client
	Endpoint string
	User     string
	Password string
}

// Send posts one batch, and fails unless VictoriaLogs took it.
func (s Sender) Send(ctx context.Context, body []byte) error {
	query := url.Values{"_stream_fields": {strings.Join(labels, ",")}, "_time_field": {"_time"}, "_msg_field": {"_msg"}}
	target := strings.TrimSuffix(s.Endpoint, "/") + "/insert/jsonline?" + query.Encode()
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, target, bytes.NewReader(body))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/stream+json")
	req.SetBasicAuth(s.User, s.Password)
	resp, err := s.Client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	_, _ = io.Copy(io.Discard, resp.Body)
	if resp.StatusCode/100 != 2 {
		return fmt.Errorf("the monitoring server answered %s", resp.Status)
	}
	return nil
}
