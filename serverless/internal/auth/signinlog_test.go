package auth

import (
	"bytes"
	"encoding/json"
	"log/slog"
	"strings"
	"testing"
)

// signInLines runs sign-in with the default logger writing JSON to a buffer, as the functions'
// is (cmd/api), and returns the lines whose event is signed-in.
func signInLines(t *testing.T, signIn func()) []map[string]any {
	t.Helper()
	previous := slog.Default()
	t.Cleanup(func() { slog.SetDefault(previous) })
	var out bytes.Buffer
	slog.SetDefault(slog.New(slog.NewJSONHandler(&out, nil)))

	signIn()

	var lines []map[string]any
	for _, raw := range strings.Split(strings.TrimSpace(out.String()), "\n") {
		var line map[string]any
		if json.Unmarshal([]byte(raw), &line) == nil && line["event"] == "signed-in" {
			lines = append(lines, line)
		}
	}
	return lines
}

// The monitoring server's usage statistics count sign-ins and distinct users by these fields
// (#781): a renamed one would leave the dashboard counting nothing, with no error anywhere.
func TestAWebsiteSignInIsLoggedWithTheFieldsTheStatisticsCountBy(t *testing.T) {
	f := newFakeProvider(t)
	s, _ := serviceFor(f)

	lines := signInLines(t, func() { signIn(t, s, f, newBrowser(), nil) })

	if len(lines) != 1 {
		t.Fatalf("want one signed-in line, got %v", lines)
	}
	if l := lines[0]; l["user"] != "subject-1" || l["provider"] != "main" || l["session"] != nil {
		t.Errorf("got %v; want user subject-1, provider main, and no session, as on the website", l)
	}
}

// The app's sign-in carries session app beside them, which is how the statistics tell the app's
// sign-ins from the website's (#781).
func TestAnAppSignInIsLoggedWithTheFieldsTheStatisticsCountBy(t *testing.T) {
	f := newFakeProvider(t)
	s, _ := serviceFor(f)

	lines := signInLines(t, func() { startApp(t, s, f.sign(nil)) })

	if len(lines) != 1 {
		t.Fatalf("want one signed-in line, got %v", lines)
	}
	if l := lines[0]; l["user"] != "subject-1" || l["provider"] != "main" || l["session"] != "app" {
		t.Errorf("got %v; want user subject-1, provider main, and session app", l)
	}
}
