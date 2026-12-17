package main

import (
	"log/slog"
	"time"
)

// startTimes is what each step of a cold start took (#801): Lambda's initDurationMs says how long
// the start took, these which step it waited for.
type startTimes struct {
	// config is loading the AWS configuration.
	config time.Duration
	// dynamodb is opening the DynamoDB connection, primed whether it was opened: a failure takes
	// its time too, up to Prime's timeout, but is no connection time.
	dynamodb time.Duration
	primed   bool
	// secrets is reading the client secrets from Secrets Manager, beside the DynamoDB connection,
	// so each may slow the other a little on the function's share of a CPU.
	secrets time.Duration
	// total is from main's start to this line.
	total time.Duration
}

// logStart writes times as one line, "initialised", in milliseconds.
func logStart(logger *slog.Logger, times startTimes) {
	logger.Info("initialised", "initConfigMs", milliseconds(times.config),
		"initDynamodbMs", milliseconds(times.dynamodb), "initDynamodbPrimed", times.primed,
		"initSecretsMs", milliseconds(times.secrets), "initTotalMs", milliseconds(times.total))
}

// milliseconds is d in milliseconds with their fraction, as the REPORT line gives initDurationMs.
func milliseconds(d time.Duration) float64 {
	return float64(d.Microseconds()) / 1000
}
