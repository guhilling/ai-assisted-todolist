package api

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/guhilling/ai-assisted-todolist/serverless/internal/auth"
	"github.com/guhilling/ai-assisted-todolist/serverless/internal/board"
	"github.com/guhilling/ai-assisted-todolist/serverless/internal/push"
)

// notified is one change the API told of, and whose it was.
type notified struct {
	email  string
	change push.Change
}

// memNotifier records the changes it is told of, or fails to be told.
type memNotifier struct {
	told    []notified
	failing error
}

func (n *memNotifier) Notify(_ context.Context, email string, c push.Change) error {
	if n.failing != nil {
		return n.failing
	}
	n.told = append(n.told, notified{email, c})
	return nil
}

// changingBoard is a memBoard that says what a replace or a delete changed, as the store does.
type changingBoard struct{ *memBoard }

func (b changingBoard) ReplaceFrom(ctx context.Context, email string, t board.Task, keepTime bool) (board.Task, board.State, bool, error) {
	was := b.tasks[email][t.ID].State
	got, found, err := b.Replace(ctx, email, t, keepTime)
	return got, was, found, err
}

func (b changingBoard) DeleteTask(ctx context.Context, email string, id int64) (board.Task, bool, error) {
	was := b.tasks[email][id]
	found, err := b.Delete(ctx, email, id)
	return was, found, err
}

// pushingServer is a server for alice on the website whose changes are told to the notifier.
func pushingServer() (*Server, *memNotifier) {
	n := &memNotifier{}
	b := changingBoard{newMemBoard()}
	return &Server{Caller: as(alice), Tasks: b, Writes: b, Notifier: n, Now: noon}, n
}

// createdTask is the id of a task alice creates, with what the notifier was told of it cleared.
func createdTask(t *testing.T, s *Server, n *memNotifier, description, state string) int64 {
	t.Helper()
	id := answered(t, send(s, "POST", "/api/tasks", taskJSON(description, "2026-11-20", "MEDIUM", state)),
		http.StatusCreated).ID
	n.told = nil
	return id
}

// toldOnce checks that the notifier was told of exactly want, for alice.
func toldOnce(t *testing.T, n *memNotifier, want push.Change) {
	t.Helper()
	if len(n.told) != 1 || n.told[0].email != alice || n.told[0].change != want {
		t.Errorf("told %+v; want %+v for %s", n.told, want, alice)
	}
}

func TestACreatedTaskIsPushedAsAdded(t *testing.T) {
	s, n := pushingServer()

	id := answered(t, send(s, "POST", "/api/tasks", taskJSON("Buy milk", "2026-11-20", "MEDIUM", "TODO")),
		http.StatusCreated).ID

	// From the website, so no device is left out.
	toldOnce(t, n, push.Change{TaskID: id, Kind: push.Added, Description: "Buy milk"})
}

func TestAnUndoneDeletionIsPushedAsAdded(t *testing.T) {
	s, _, _ := attachedServer(as(alice))
	n := &memNotifier{}
	s.Notifier = n

	rec := send(s, "POST", "/api/tasks",
		`{"description":"Deleted by mistake","dueDate":"2026-11-11","importance":"MEDIUM","state":"TODO","attachmentIds":[1]}`)

	toldOnce(t, n, push.Change{TaskID: answered(t, rec, http.StatusCreated).ID, Kind: push.Added,
		Description: "Deleted by mistake"})
}

func TestAnAddedDraftIsPushedAsAdded(t *testing.T) {
	s, n := pushingServer()
	draft := startedDraft(t, s)

	send(s, "POST", addPath(draft), taskJSON("From a share", "2026-11-20", "MEDIUM", "TODO"))

	toldOnce(t, n, push.Change{TaskID: draft, Kind: push.Added, Description: "From a share"})
}

func TestAReplacedTaskIsPushedAsDoneReopenedOrChanged(t *testing.T) {
	s, n := pushingServer()
	id := createdTask(t, s, n, "Buy milk", "TODO")
	path := fmt.Sprintf("/api/tasks/%d", id)

	for _, step := range []struct {
		description, state string
		want               push.Kind
	}{
		{"Buy milk", "DONE", push.Done},
		{"Buy oat milk", "DONE", push.Changed},
		{"Buy oat milk", "TODO", push.Reopened},
		{"Buy oat milk, 2 l", "TODO", push.Changed},
		{"Buy oat milk, 2 l", "TODO", push.Changed},
	} {
		n.told = nil
		answered(t, send(s, "PUT", path, taskJSON(step.description, "2026-11-20", "MEDIUM", step.state)), http.StatusOK)
		toldOnce(t, n, push.Change{TaskID: id, Kind: step.want, Description: step.description})
	}
}

func TestADeletedTaskIsPushedWithItsDescription(t *testing.T) {
	s, n := pushingServer()
	id := createdTask(t, s, n, "Buy milk", "TODO")

	if rec := send(s, "DELETE", fmt.Sprintf("/api/tasks/%d", id), ""); rec.Code != http.StatusNoContent {
		t.Fatalf("delete: %d", rec.Code)
	}

	toldOnce(t, n, push.Change{TaskID: id, Kind: push.Deleted, Description: "Buy milk"})
}

func TestNothingThatChangesNoTaskIsPushed(t *testing.T) {
	s, n := pushingServer()
	draft := startedDraft(t, s)

	for _, r := range []struct{ method, path, body string }{
		{"POST", "/api/tasks", taskJSON("", "2026-11-20", "MEDIUM", "TODO")},
		{"POST", "/api/tasks", taskJSON("In the past", "2020-01-01", "MEDIUM", "TODO")},
		{"PUT", "/api/tasks/99", taskJSON("Nobody's", "2026-11-20", "MEDIUM", "TODO")},
		{"DELETE", "/api/tasks/99", ""},
		{"POST", "/api/tasks/drafts", ""},
		{"DELETE", fmt.Sprintf("/api/tasks/drafts/%d", draft), ""},
		{"POST", addPath(98), taskJSON("No such draft", "2026-11-20", "MEDIUM", "TODO")},
	} {
		send(s, r.method, r.path, r.body)
	}

	if len(n.told) != 0 {
		t.Errorf("told %+v", n.told)
	}
}

func TestATaskBeyondTheLimitIsNotPushed(t *testing.T) {
	s, n := pushingServer()
	s.Writes = fullBoard{newMemBoard()}

	send(s, "POST", "/api/tasks", taskJSON("One too many", "2026-11-20", "MEDIUM", "TODO"))

	if len(n.told) != 0 {
		t.Errorf("told %+v", n.told)
	}
}

func TestAChangeFromAnAppLeavesOutItsOwnDevice(t *testing.T) {
	s, n := pushingServer()
	req := httptest.NewRequest("POST", "/api/tasks", strings.NewReader(taskJSON("Buy milk", "2026-11-20", "MEDIUM", "TODO")))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+auth.AppSessionPrefix+"abc")
	rec := httptest.NewRecorder()

	Routes(s).ServeHTTP(rec, req)

	if len(n.told) != 1 || n.told[0].change.ExceptSession != auth.CallersAppSessionKey(req) ||
		n.told[0].change.ExceptSession == "" {
		t.Errorf("told %+v; want the app's session left out", n.told)
	}
}

func TestAChangeIsAnsweredAsEverWhenItCannotBePushed(t *testing.T) {
	s, n := pushingServer()
	n.failing = errors.New("Lambda is down")

	rec := send(s, "POST", "/api/tasks", taskJSON("Buy milk", "2026-11-20", "MEDIUM", "TODO"))
	id := answered(t, rec, http.StatusCreated).ID
	if rec := send(s, "PUT", fmt.Sprintf("/api/tasks/%d", id), taskJSON("Buy milk", "2026-11-20", "MEDIUM", "DONE")); rec.Code != http.StatusOK {
		t.Errorf("replace: %d", rec.Code)
	}
	if rec := send(s, "DELETE", fmt.Sprintf("/api/tasks/%d", id), ""); rec.Code != http.StatusNoContent {
		t.Errorf("delete: %d", rec.Code)
	}
}

func TestWritesThatCannotSayWhatChangedPushOnlyWhatIsAdded(t *testing.T) {
	// Without the state a task was in, done could not be told from changed, nor a deleted task named.
	s, n := pushingServer()
	b := newMemBoard()
	s.Tasks, s.Writes = b, b
	id := answered(t, send(s, "POST", "/api/tasks", taskJSON("Buy milk", "2026-11-20", "MEDIUM", "TODO")),
		http.StatusCreated).ID
	n.told = nil

	answered(t, send(s, "PUT", fmt.Sprintf("/api/tasks/%d", id), taskJSON("Buy milk", "2026-11-20", "MEDIUM", "DONE")), http.StatusOK)
	if rec := send(s, "DELETE", fmt.Sprintf("/api/tasks/%d", id), ""); rec.Code != http.StatusNoContent {
		t.Fatalf("delete: %d", rec.Code)
	}

	if len(n.told) != 0 {
		t.Errorf("told %+v", n.told)
	}
}
