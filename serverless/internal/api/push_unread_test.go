package api

import (
	"context"
	"fmt"
	"net/http"
	"testing"

	"github.com/guhilling/ai-assisted-todolist/serverless/internal/board"
)

// unreadBoard is a changingBoard whose delete finds the task, but whose read just before found
// none: a task that came about in between, as a draft added at that moment.
type unreadBoard struct{ changingBoard }

func (b unreadBoard) DeleteTask(ctx context.Context, email string, id int64) (board.Task, bool, error) {
	found, err := b.Delete(ctx, email, id)
	return board.Task{}, found, err
}

func TestADeletedTaskThatCouldNotBeReadFirstIsDeletedWithoutAPush(t *testing.T) {
	n := &memNotifier{}
	b := unreadBoard{changingBoard{newMemBoard()}}
	s := &Server{Caller: as(alice), Tasks: b, Writes: b, Notifier: n, Now: noon}
	id := createdTask(t, s, n, "Buy milk", "TODO")

	if rec := send(s, "DELETE", fmt.Sprintf("/api/tasks/%d", id), ""); rec.Code != http.StatusNoContent {
		t.Fatalf("delete: %d", rec.Code)
	}

	if len(b.tasks[alice]) != 0 {
		t.Error("the task is still there")
	}
	if len(n.told) != 0 {
		t.Errorf("told %+v; want no push for a task it cannot name", n.told)
	}
}
