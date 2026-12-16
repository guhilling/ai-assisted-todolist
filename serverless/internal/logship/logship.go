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
		// As API Gateway writes it when an error message breaks its quoting; the line goes as it
		// is, but for a device's installation id, which stays in CloudWatch (#794).
		return Record{"_msg": devicePath.ReplaceAllString(message, "/api/devices/{id}")}
	}
	route := Route(line.Path)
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

// devicePath is a device's path in an access line's raw text, up to its installation id.
var devicePath = regexp.MustCompile(`/api/devices/[^/"\s?]+`)

// given says whether an access log variable has a value: API Gateway writes an empty one as "-".
func given(value string) bool {
	return value != "" && value != "-"
}

// owners are the path words whose next segment is an id, and words the ids that follow them,
// which are part of the route.
var (
	owners = map[string]bool{"tasks": true, "drafts": true, "attachments": true, "devices": true}
	words  = map[string]bool{"drafts": true, "links": true}
)

// routes are the contract's paths (doc/api/openapi.json) with their ids as {id}, but for a
// sign-in's provider, which signIn matches; the tests keep the two in step both ways.
var routes = map[string]bool{
	"/api/account":                                    true,
	"/api/auth/app-session":                           true,
	"/api/auth/login":                                 true,
	"/api/auth/logout":                                true,
	"/api/auth/me":                                    true,
	"/api/auth/providers":                             true,
	"/api/devices/{id}":                               true,
	"/api/tasks":                                      true,
	"/api/tasks/drafts":                               true,
	"/api/tasks/drafts/{id}":                          true,
	"/api/tasks/drafts/{id}/add":                      true,
	"/api/tasks/{id}":                                 true,
	"/api/tasks/{id}/attachments":                     true,
	"/api/tasks/{id}/attachments/links":               true,
	"/api/tasks/{id}/attachments/{id}":                true,
	"/api/tasks/{id}/attachments/{id}/confirm":        true,
	"/api/tasks/{id}/attachments/{id}/link":           true,
	"/api/tasks/{id}/attachments/{id}/thumbnail-link": true,
	"/api/version":                                    true,
}

// signIn is a sign-in with one provider, which keeps the provider's id: the deployment configures
// its providers, so logship cannot know them, and takes a word such an id is (#799).
var signIn = regexp.MustCompile(`^/api/auth/login/[a-z][a-z0-9-]{0,31}$`)

// Route is a path with its ids replaced by {id}: /api/tasks/{id}/attachments/{id}/confirm. A path
// that is none of the contract's is other, so a scanner's paths become one route rather than one
// each, with text anyone can choose (#799); a trailing slash keeps its route.
func Route(path string) string {
	segments := strings.Split(path, "/")
	for i := 1; i < len(segments); i++ {
		if owners[segments[i-1]] && segments[i] != "" && !words[segments[i]] {
			segments[i] = "{id}"
		}
	}
	route := strings.Join(segments, "/")
	if routes[strings.TrimSuffix(route, "/")] || signIn.MatchString(route) {
		return route
	}
	return "other"
}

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
