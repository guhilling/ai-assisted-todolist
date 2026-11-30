// Package push is the push notification a change to a task becomes on its owner's other devices
// (#277): which changes push, what the notification says in a device's language, and the event
// the API hands the push function. It is plain Go: the API invokes the function through
// internal/notify, the function reads the devices through internal/store, and the services that
// deliver a push are internal/push/apns and internal/push/fcm.
package push

import (
	"strconv"

	"github.com/guhilling/ai-assisted-todolist/serverless/internal/board"
	"github.com/guhilling/ai-assisted-todolist/serverless/internal/device"
)

// Kind is what happened to a task, as a push says it. Drafts, attachments and deleting the
// account push nothing (the decision on #277).
type Kind string

// The kinds of change that push, as the event spells them.
const (
	// Added is a task created, an undone deletion re-creating one, or a draft added as one.
	Added Kind = "ADDED"
	// Changed is a task replaced without its state turning: its description, due date or time,
	// or importance, or nothing visible at all.
	Changed Kind = "CHANGED"
	// Done is a task replaced from open to done.
	Done Kind = "DONE"
	// Reopened is a task replaced from done to open.
	Reopened Kind = "REOPENED"
	// Deleted is a task deleted.
	Deleted Kind = "DELETED"
)

// Known says whether k is one of the kinds a push is sent for, and so one MessageFor has words for.
func (k Kind) Known() bool {
	_, ok := verbs[device.English][k]
	return ok
}

// KindOfReplace is what replacing a task in state was with one in state now did: Done or
// Reopened when the state turned between open and done, Changed otherwise.
func KindOfReplace(was, now board.State) Kind {
	switch {
	case was != board.StateDone && now == board.StateDone:
		return Done
	case was == board.StateDone && now != board.StateDone:
		return Reopened
	}
	return Changed
}

// Change is one change to a task that pushes: the task, what happened to it, its description,
// and the key of the app session that made it, whose device is left out; "" when the website or
// an ID token made it.
type Change struct {
	TaskID        int64  `json:"taskId"`
	Kind          Kind   `json:"kind"`
	Description   string `json:"description"`
	ExceptSession string `json:"exceptSession,omitempty"`
}

// Event is what the API hands the push function for a change: the owner's partition key, which
// names their devices (internal/store's OwnerKey), and the change.
type Event struct {
	Owner string `json:"owner"`
	Change
}

// Message is a push as a device shows it: a title and a body, the id a later push for the same
// task replaces it by, and the task's id for the app to open the board with, as text, since FCM's
// data carries only text.
type Message struct {
	Title, Body string
	CollapseID  string
	TaskID      string
}

// title is every push's title.
const title = "TaskFest"

// verbs is what each kind of change is called, in each language the app speaks.
var verbs = map[device.Language]map[Kind]string{
	device.English: {Added: "Added", Changed: "Changed", Done: "Done", Reopened: "Reopened", Deleted: "Deleted"},
	device.German:  {Added: "Neu", Changed: "Geändert", Done: "Erledigt", Reopened: "Wieder offen", Deleted: "Gelöscht"},
}

// MessageFor is the push a device in language gets for c: "TaskFest", and what happened before
// the task's description ("Added: Buy milk"). A language the backend does not know gets English.
func MessageFor(language device.Language, c Change) Message {
	words, ok := verbs[language]
	if !ok {
		words = verbs[device.English]
	}
	id := strconv.FormatInt(c.TaskID, 10)
	return Message{Title: title, Body: words[c.Kind] + ": " + c.Description, CollapseID: "task-" + id, TaskID: id}
}
