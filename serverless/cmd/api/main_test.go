package main

import (
	"bytes"
	"encoding/json"
	"log/slog"
	"testing"
)

// The sign-in's line reaches the monitoring server with its fields, as the other functions' lines
// do: as plain text, event, user and provider were only words in the message, which no dashboard
// counts by (#781).
func TestLogsAreJSONWithTheirFields(t *testing.T) {
	previous := slog.Default()
	t.Cleanup(func() { slog.SetDefault(previous) })
	var out bytes.Buffer

	logJSON(&out)
	slog.Info("signed-in", "event", "signed-in", "user", "subject-1", "provider", "google")

	var line map[string]any
	if err := json.Unmarshal(out.Bytes(), &line); err != nil {
		t.Fatalf("the line is not JSON: %q", out.String())
	}
	for key, want := range map[string]string{
		"level": "INFO", "msg": "signed-in", "event": "signed-in", "user": "subject-1", "provider": "google",
	} {
		if line[key] != want {
			t.Errorf("%s = %v, want %q", key, line[key], want)
		}
	}
}
