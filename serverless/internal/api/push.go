package api

import (
	"context"
	"log/slog"
	"net/http"
	"time"

	"github.com/guhilling/ai-assisted-todolist/serverless/internal/auth"
	"github.com/guhilling/ai-assisted-todolist/serverless/internal/board"
	"github.com/guhilling/ai-assisted-todolist/serverless/internal/push"
)

// Notifier is told of each change to a task once it is written, for a push to its owner's other
// devices (#277): internal/notify's, which invokes the push function, or a test's. The owner is
// the email their account is keyed by, as Caller gives it. An error is logged and never fails the
// request: the change is made, and a retry would make it twice.
type Notifier interface {
	Notify(ctx context.Context, email string, c push.Change) error
}

// ChangeWrites is what TaskWrites also offers for a push to say what a replace or a delete did:
// internal/store's Writes, or a test's. Without it, a replace and a delete push nothing, since done
// could not be told from changed, nor a deleted task named.
type ChangeWrites interface {
	// ReplaceFrom is Replace, which also says the state the task was in before.
	ReplaceFrom(ctx context.Context, email string, t board.Task, keepTime bool) (board.Task, board.State, bool, error)
	// DeleteTask is Delete, which also says the task it deleted, as read just before: the zero
	// Task when the read found none, which pushes nothing.
	DeleteTask(ctx context.Context, email string, id int64) (board.Task, bool, error)
}

// DraftAdds is what TaskWrites also offers for a push to tell a draft added from an add retried
// after it went through (#427), whose answer was lost: internal/store's Writes, or a test's. A
// retried add is no new task and pushes nothing; without DraftAdds, every add pushes as added.
type DraftAdds interface {
	// AddDraftOrRetry is AddDraft, which also says whether the add was retried: whether the
	// draft had already become the task, so that the values only went to it.
	AddDraftOrRetry(ctx context.Context, email string, t board.Task, now time.Time) (board.Task, bool, bool, error)
}

// changeWrites is Writes as ChangeWrites, when there is a Notifier to tell and Writes can say what
// changed; ok false otherwise, and then nothing is read or written beyond what the request needs.
func (s *Server) changeWrites() (ChangeWrites, bool) {
	if s.Notifier == nil {
		return nil, false
	}
	w, ok := s.Writes.(ChangeWrites)
	return w, ok
}

// notify tells the Notifier, if there is one, that the caller's task t underwent kind. The device
// of the request's app session, if it came from one, is left out. It is told even when the caller
// has gone meanwhile, as the change is made; a failure is logged.
func (s *Server) notify(r *http.Request, email string, kind push.Kind, t board.Task) {
	if s.Notifier == nil {
		return
	}
	ctx := context.WithoutCancel(r.Context())
	c := push.Change{TaskID: t.ID, Kind: kind, Description: t.Description,
		ExceptSession: auth.CallersAppSessionKey(r)}
	if err := s.Notifier.Notify(ctx, email, c); err != nil {
		slog.ErrorContext(ctx, "a change could not be handed on for a push", "task", t.ID, "kind", kind,
			"error", err)
	}
}
