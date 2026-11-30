package push

import (
	"encoding/json"
	"testing"

	"github.com/guhilling/ai-assisted-todolist/serverless/internal/board"
	"github.com/guhilling/ai-assisted-todolist/serverless/internal/device"
)

func TestAPushSaysWhatHappenedToTheTaskInTheDevicesLanguage(t *testing.T) {
	cases := []struct {
		kind     Kind
		language device.Language
		body     string
	}{
		{Added, device.English, "Added: Buy milk"},
		{Changed, device.English, "Changed: Buy milk"},
		{Done, device.English, "Done: Buy milk"},
		{Reopened, device.English, "Reopened: Buy milk"},
		{Deleted, device.English, "Deleted: Buy milk"},
		{Added, device.German, "Neu: Buy milk"},
		{Changed, device.German, "Geändert: Buy milk"},
		{Done, device.German, "Erledigt: Buy milk"},
		{Reopened, device.German, "Wieder offen: Buy milk"},
		{Deleted, device.German, "Gelöscht: Buy milk"},
	}
	for _, c := range cases {
		got := MessageFor(c.language, Change{TaskID: 7, Kind: c.kind, Description: "Buy milk"})
		if got.Title != "TaskFest" || got.Body != c.body {
			t.Errorf("%s in %s: %+v; want TaskFest, %q", c.kind, c.language, got, c.body)
		}
	}
}

func TestALanguageTheBackendDoesNotKnowGetsEnglish(t *testing.T) {
	// device.Check refuses one at registration; a device stored before a language went would
	// still get its push.
	got := MessageFor("fr", Change{TaskID: 7, Kind: Done, Description: "Buy milk"})

	if got.Body != "Done: Buy milk" {
		t.Errorf("%q", got.Body)
	}
}

func TestAPushForATaskReplacesTheOneStillShowingForIt(t *testing.T) {
	first := MessageFor(device.English, Change{TaskID: 42, Kind: Added, Description: "Buy milk"})
	later := MessageFor(device.German, Change{TaskID: 42, Kind: Done, Description: "Buy milk"})
	other := MessageFor(device.English, Change{TaskID: 43, Kind: Added, Description: "Buy milk"})

	if first.CollapseID != "task-42" || later.CollapseID != first.CollapseID || other.CollapseID == first.CollapseID {
		t.Errorf("collapse ids %q, %q, %q", first.CollapseID, later.CollapseID, other.CollapseID)
	}
	if first.TaskID != "42" {
		t.Errorf("task id %q; want the id as text, as FCM's data carries only text", first.TaskID)
	}
}

func TestAReplaceIsDoneOrReopenedOnlyWhenItsStateTurns(t *testing.T) {
	cases := []struct {
		was, now board.State
		want     Kind
	}{
		{board.StateTodo, board.StateDone, Done},
		{board.StateWorking, board.StateDone, Done},
		{board.StateDone, board.StateTodo, Reopened},
		{board.StateTodo, board.StateTodo, Changed},
		{board.StateDone, board.StateDone, Changed},
	}
	for _, c := range cases {
		if got := KindOfReplace(c.was, c.now); got != c.want {
			t.Errorf("%s to %s: %s; want %s", c.was, c.now, got, c.want)
		}
	}
}

func TestAnEventTravelsAsJSON(t *testing.T) {
	e := Event{Owner: "USER#abc", Change: Change{TaskID: 7, Kind: Deleted, Description: "Buy milk",
		ExceptSession: "f00"}}

	b, err := json.Marshal(e)
	if err != nil {
		t.Fatal(err)
	}
	want := `{"owner":"USER#abc","taskId":7,"kind":"DELETED","description":"Buy milk","exceptSession":"f00"}`
	if string(b) != want {
		t.Errorf("%s\nwant %s", b, want)
	}
	var back Event
	if err := json.Unmarshal(b, &back); err != nil || back != e {
		t.Errorf("%+v, %v", back, err)
	}
}

func TestOnlyTheFiveKindsAreKnown(t *testing.T) {
	for _, k := range []Kind{Added, Changed, Done, Reopened, Deleted} {
		if !k.Known() {
			t.Errorf("%s unknown", k)
		}
	}
	for _, k := range []Kind{"", "added", "EATEN"} {
		if k.Known() {
			t.Errorf("%q known", k)
		}
	}
}
