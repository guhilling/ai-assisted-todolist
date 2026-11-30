package api

import (
	"context"
	"net/http"
	"testing"
	"time"

	"github.com/guhilling/ai-assisted-todolist/serverless/internal/board"
	"github.com/guhilling/ai-assisted-todolist/serverless/internal/push"
)

// retryingBoard is a changingBoard that also says whether a draft's add was retried, as the store
// does: when the draft had already become the task.
type retryingBoard struct{ changingBoard }

func (b retryingBoard) AddDraftOrRetry(ctx context.Context, email string, t board.Task, now time.Time) (board.Task, bool, bool, error) {
	retried := !b.drafts[email][t.ID]
	added, found, err := b.AddDraft(ctx, email, t, now)
	return added, retried && found, found, err
}

func TestADraftAddRetriedAfterItWentThroughPushesNothingMore(t *testing.T) {
	// Its answer was lost, and the app sent it again (#427): the task is not added a second time.
	n := &memNotifier{}
	b := retryingBoard{changingBoard{newMemBoard()}}
	s := &Server{Caller: as(alice), Tasks: b, Writes: b, Notifier: n, Now: noon}
	draft := startedDraft(t, s)

	answered(t, send(s, "POST", addPath(draft), taskJSON("From a share", "2026-11-20", "MEDIUM", "TODO")), http.StatusCreated)
	answered(t, send(s, "POST", addPath(draft), taskJSON("From a share", "2026-11-20", "MEDIUM", "TODO")), http.StatusCreated)

	toldOnce(t, n, push.Change{TaskID: draft, Kind: push.Added, Description: "From a share"})
}
