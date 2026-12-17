package main

import (
	"log/slog"
	"sync"
	"time"
)

// startTimes collects what each step of a cold start took, for one line at its end (#801): Lambda's
// initDurationMs says how long the start took, this line which step it waited for. Its steps may
// end on other goroutines, as the DynamoDB connection's does.
type startTimes struct {
	now   func() time.Time
	began time.Time
	mu    sync.Mutex
	steps []any
}

// newStartTimes starts the clock, now being time.Now but in a test.
func newStartTimes(now func() time.Time) *startTimes {
	return &startTimes{now: now, began: now()}
}

// step starts timing a step and returns what ends it, which records it under field, such as
// initSecretsMs.
func (s *startTimes) step(field string) func() {
	began := s.now()
	return func() {
		took := s.now().Sub(began)
		s.mu.Lock()
		defer s.mu.Unlock()
		s.steps = append(s.steps, field, milliseconds(took))
	}
}

// log writes the line, "initialised", with each step that has ended and initTotalMs, the time
// since newStartTimes. The Go runtime's own start, before main, is in initDurationMs only.
func (s *startTimes) log(logger *slog.Logger) {
	total := milliseconds(s.now().Sub(s.began))
	s.mu.Lock()
	defer s.mu.Unlock()
	logger.Info("initialised", append(s.steps, "initTotalMs", total)...)
}

// milliseconds is d in milliseconds with their fraction, as the REPORT line gives initDurationMs.
func milliseconds(d time.Duration) float64 {
	return float64(d.Microseconds()) / 1000
}
