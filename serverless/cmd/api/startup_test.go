package main

import (
	"bytes"
	"encoding/json"
	"testing"
	"time"
)

// The line at the end of a cold start says what each step took (#801), so the monitoring server
// shows which one Lambda's initDurationMs waits for: initConfigMs, initDynamodbMs and so on, in
// milliseconds with their fractions, as the REPORT line's are.
func TestTheStartSaysWhatEachStepTook(t *testing.T) {
	line := startLine(t, startTimes{
		config: 12500 * time.Microsecond, dynamodb: 80 * time.Millisecond, primed: true,
		secrets: 60 * time.Millisecond, total: 96500 * time.Microsecond,
	})

	if line["msg"] != "initialised" {
		t.Errorf("msg = %v, want initialised", line["msg"])
	}
	for key, want := range map[string]any{
		"initConfigMs": 12.5, "initDynamodbMs": 80.0, "initDynamodbPrimed": true, "initSecretsMs": 60.0,
		"initTotalMs": 96.5,
	} {
		if line[key] != want {
			t.Errorf("%s = %v, want %v", key, line[key], want)
		}
	}
}

// A connection that could not be opened took its time too, up to the two seconds Prime is given,
// but is no connection time: initDynamodbPrimed false keeps it out of the step's figures.
func TestAConnectionThatFailedSaysSo(t *testing.T) {
	line := startLine(t, startTimes{dynamodb: 2 * time.Second, primed: false})

	if line["initDynamodbPrimed"] != false {
		t.Errorf("initDynamodbPrimed = %v, want false", line["initDynamodbPrimed"])
	}
}

// startLine logs times as main does, and returns the line's fields.
func startLine(t *testing.T, times startTimes) map[string]any {
	t.Helper()
	var out bytes.Buffer
	logStart(jsonLogger(&out), times)
	var line map[string]any
	if err := json.Unmarshal(out.Bytes(), &line); err != nil {
		t.Fatalf("the line is not JSON: %q", out.String())
	}
	return line
}
