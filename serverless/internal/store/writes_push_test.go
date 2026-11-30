package store

import (
	"context"
	"testing"

	"github.com/guhilling/ai-assisted-todolist/serverless/internal/board"
)

func TestAReplaceForAPushSaysTheStateTheTaskWasIn(t *testing.T) {
	// So that a push tells done and reopened from any other change (#277).
	client, table := localTable(t)
	w, s := NewWrites(client, table), New(client, table)
	ctx := context.Background()
	created, _ := w.Create(ctx, one, newTask("Before"))
	done := board.Task{ID: created.ID, Description: "After", DueDate: "2099-12-01",
		Importance: board.ImportanceHigh, State: board.StateDone}

	got, was, found, err := w.ReplaceFrom(ctx, one, done, false)

	if err != nil || !found {
		t.Fatalf("found %v, %v", found, err)
	}
	if was != board.StateTodo || got != done {
		t.Errorf("was %s, answered %+v", was, got)
	}
	if stored := boardOf(t, s, one)[created.ID]; stored != done {
		t.Errorf("stored %+v", stored)
	}
	if _, was, _, _ := w.ReplaceFrom(ctx, one, done, false); was != board.StateDone {
		t.Errorf("replaced again, was %s", was)
	}
}

func TestAReplaceForAPushAnswersAsAReplaceDoes(t *testing.T) {
	// The kept time and zone too (#497), which the request did not send.
	client, table := localTable(t)
	w := NewWrites(client, table)
	ctx := context.Background()
	at, zone := "16:45", "America/New_York"
	task := newTask("Kept")
	task.DueTime, task.TimeZone = &at, &zone
	created, _ := w.Create(ctx, one, task)
	renamed := newTask("Kept, renamed")
	renamed.ID = created.ID

	got, _, _, err := w.ReplaceFrom(ctx, one, renamed, true)

	if err != nil {
		t.Fatal(err)
	}
	want, _, _ := w.Replace(ctx, one, renamed, true)
	if got.Description != want.Description || got.DueTime == nil || *got.DueTime != at ||
		got.TimeZone == nil || *got.TimeZone != zone || got.State != want.State || got.ID != want.ID {
		t.Errorf("got %+v; want %+v", got, want)
	}
}

func TestAnotherUsersTaskIsNotFoundToReplaceForAPush(t *testing.T) {
	client, table := localTable(t)
	w, s := NewWrites(client, table), New(client, table)
	ctx := context.Background()
	theirs, _ := w.Create(ctx, two, newTask("Theirs"))
	takeover := newTask("attempted takeover")
	takeover.ID = theirs.ID

	_, _, found, err := w.ReplaceFrom(ctx, one, takeover, false)

	if err != nil || found {
		t.Fatalf("found %v, %v", found, err)
	}
	if len(boardOf(t, s, one)) != 0 || boardOf(t, s, two)[theirs.ID].Description != "Theirs" {
		t.Error("a task was written")
	}
}

func TestADeleteForAPushSaysWhatWasDeleted(t *testing.T) {
	client, table := localTable(t)
	w, s := NewWrites(client, table), New(client, table)
	ctx := context.Background()
	created, _ := w.Create(ctx, one, newTask("Gone soon"))

	got, found, err := w.DeleteTask(ctx, one, created.ID)

	if err != nil || !found {
		t.Fatalf("found %v, %v", found, err)
	}
	if got != created {
		t.Errorf("answered %+v; want %+v", got, created)
	}
	if len(boardOf(t, s, one)) != 0 {
		t.Error("the task is still there")
	}
}

func TestAnotherUsersTaskIsNotFoundToDeleteForAPush(t *testing.T) {
	client, table := localTable(t)
	w, s := NewWrites(client, table), New(client, table)
	ctx := context.Background()
	theirs, _ := w.Create(ctx, two, newTask("Theirs"))

	_, found, err := w.DeleteTask(ctx, one, theirs.ID)

	if err != nil || found {
		t.Fatalf("found %v, %v", found, err)
	}
	if boardOf(t, s, two)[theirs.ID].Description != "Theirs" {
		t.Error("the other user's task went")
	}
}
