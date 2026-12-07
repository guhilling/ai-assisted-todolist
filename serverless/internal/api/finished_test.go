package api

import (
	"context"
	"errors"
	"net/http"
	"testing"
	"time"
)

// weekStartingBoard is a memBoard that also starts the week of tasks finished before #727, as the
// store does, and records whose.
type weekStartingBoard struct {
	*memBoard
	started []string
	failing error
}

func (b *weekStartingBoard) StartFinishedWeeks(_ context.Context, email string) error {
	b.started = append(b.started, email)
	return b.failing
}

func TestReadingTheBoardStartsTheWeekOfTasksFinishedBeforeItExisted(t *testing.T) {
	b := &weekStartingBoard{memBoard: newMemBoard()}

	rec := get(&Server{Caller: as(alice), Tasks: b, Writes: b, Now: noon}, "/api/tasks")

	if rec.Code != http.StatusOK {
		t.Fatalf("got %d", rec.Code)
	}
	if len(b.started) != 1 || b.started[0] != alice {
		t.Errorf("started the weeks of %v", b.started)
	}
}

func TestTheBoardIsAnsweredWhenStartingTheWeeksFails(t *testing.T) {
	// Best effort: the next read tries again.
	b := &weekStartingBoard{memBoard: newMemBoard(), failing: errors.New("throttled")}

	rec := get(&Server{Caller: as(alice), Tasks: b, Writes: b, Now: noon}, "/api/tasks")

	if rec.Code != http.StatusOK {
		t.Errorf("got %d", rec.Code)
	}
}

// deadlineBoard records whether starting the weeks had a deadline of its own.
type deadlineBoard struct {
	*memBoard
	within time.Duration
}

func (b *deadlineBoard) StartFinishedWeeks(ctx context.Context, _ string) error {
	if deadline, ok := ctx.Deadline(); ok {
		b.within = time.Until(deadline)
	}
	return nil
}

func TestStartingTheWeeksHasADeadlineOfItsOwn(t *testing.T) {
	// Many old finished tasks must not make the board's answer time out; the next read goes on.
	b := &deadlineBoard{memBoard: newMemBoard()}

	get(&Server{Caller: as(alice), Tasks: b, Writes: b, Now: noon}, "/api/tasks")

	if b.within <= 0 || b.within > finishedWeeksWithin {
		t.Errorf("a deadline %v away", b.within)
	}
}
