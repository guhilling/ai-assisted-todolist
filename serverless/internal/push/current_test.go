package push

import (
	"testing"

	"github.com/guhilling/ai-assisted-todolist/serverless/internal/board"
)

func TestAChangeIsSentAsTheTaskIsWhenItIsSent(t *testing.T) {
	// Events may arrive out of order, and a later push replaces the one showing: so what is sent
	// is what holds when it is sent, with the description the task has then.
	open := board.Task{ID: 7, Description: "Buy oat milk", State: board.StateTodo}
	done := board.Task{ID: 7, Description: "Buy oat milk", State: board.StateDone}
	cases := []struct {
		name   string
		kind   Kind
		task   board.Task
		exists bool
		send   bool
	}{
		{"added, still there", Added, open, true, true},
		{"added, gone since", Added, board.Task{}, false, false},
		{"changed, still there", Changed, done, true, true},
		{"changed, gone since", Changed, board.Task{}, false, false},
		{"done, still done", Done, done, true, true},
		{"done, reopened since", Done, open, true, false},
		{"done, gone since", Done, board.Task{}, false, false},
		{"reopened, still open", Reopened, open, true, true},
		{"reopened, done again since", Reopened, done, true, false},
		{"reopened, gone since", Reopened, board.Task{}, false, false},
		{"deleted, still gone", Deleted, board.Task{}, false, true},
		{"deleted, back since", Deleted, open, true, false},
	}
	for _, c := range cases {
		sent := Change{TaskID: 7, Kind: c.kind, Description: "Buy milk", ExceptSession: "s1"}

		got, skipped := AsItIs(sent, c.task, c.exists)

		if (skipped == "") != c.send {
			t.Errorf("%s: skipped %q; want sent %v", c.name, skipped, c.send)
			continue
		}
		if !c.send {
			continue
		}
		want := sent
		if c.exists {
			want.Description = "Buy oat milk"
		}
		if got != want {
			t.Errorf("%s: %+v; want %+v", c.name, got, want)
		}
	}
}
