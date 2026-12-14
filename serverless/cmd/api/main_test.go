package main

import (
	"bytes"
	"encoding/json"
	"testing"
)

// The API's lines reach the monitoring server with their fields, as the other functions' do: as
// plain text, a sign-in's event, user and provider were only words in the message, which no
// dashboard counts by (#781). internal/auth's tests hold the sign-in lines to those fields.
func TestLogsAreJSONWithTheirFields(t *testing.T) {
	var out bytes.Buffer

	jsonLogger(&out).Info("signed-in", "event", "signed-in", "user", "subject-1", "provider", "google")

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
