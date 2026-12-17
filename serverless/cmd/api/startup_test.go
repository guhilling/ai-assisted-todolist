package main

import (
	"bytes"
	"encoding/json"
	"testing"
	"time"
)

// A clock that moves on by the given steps, one per reading, as the start's steps take their time.
func clock(steps ...time.Duration) func() time.Time {
	now := time.Date(2026, 12, 17, 9, 0, 0, 0, time.UTC)
	return func() time.Time {
		if len(steps) > 0 {
			now = now.Add(steps[0])
			steps = steps[1:]
		}
		return now
	}
}

// The line at the end of a cold start says what each step took (#801), so the monitoring server
// shows which one Lambda's initDurationMs waits for: initConfigMs, initDynamodbMs and so on, in
// milliseconds with their fractions, as the REPORT line's are, and initTotalMs from the start on.
func TestTheStartSaysWhatEachStepTook(t *testing.T) {
	var out bytes.Buffer
	// Read at: the start, the configuration's step begins and ends, DynamoDB's begins, the
	// secrets' begins and ends, DynamoDB's ends, the end.
	ms := time.Millisecond
	times := newStartTimes(clock(0, ms, 12500*time.Microsecond, 0, 0, 60*ms, 20*ms, 3*ms))

	times.step("initConfigMs")()
	dynamodb := times.step("initDynamodbMs")
	times.step("initSecretsMs")()
	dynamodb()
	times.log(jsonLogger(&out))

	var line map[string]any
	if err := json.Unmarshal(out.Bytes(), &line); err != nil {
		t.Fatalf("the line is not JSON: %q", out.String())
	}
	if line["msg"] != "initialised" {
		t.Errorf("msg = %v, want initialised", line["msg"])
	}
	for key, want := range map[string]float64{
		"initConfigMs": 12.5, "initSecretsMs": 60, "initDynamodbMs": 80, "initTotalMs": 96.5,
	} {
		if line[key] != want {
			t.Errorf("%s = %v, want %v", key, line[key], want)
		}
	}
}

// The DynamoDB connection is opened beside the rest, so its step ends on another goroutine while
// the main one times its own: go test -race holds the two to the lock.
func TestStepsMayEndOnOtherGoroutines(t *testing.T) {
	times := newStartTimes(time.Now)
	done := make(chan struct{})
	go func() {
		defer close(done)
		times.step("initDynamodbMs")()
	}()
	times.step("initSecretsMs")()
	<-done

	var out bytes.Buffer
	times.log(jsonLogger(&out))
	var line map[string]any
	if err := json.Unmarshal(out.Bytes(), &line); err != nil {
		t.Fatalf("the line is not JSON: %q", out.String())
	}
	for _, key := range []string{"initDynamodbMs", "initSecretsMs", "initTotalMs"} {
		if _, ok := line[key]; !ok {
			t.Errorf("%s is missing from %q", key, out.String())
		}
	}
}
