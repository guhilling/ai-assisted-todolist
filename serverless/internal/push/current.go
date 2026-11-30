package push

import "github.com/guhilling/ai-assisted-todolist/serverless/internal/board"

// AsItIs is c as it holds when it is sent, given the task as it is then, t, or exists false when it
// is gone: the API queues its events asynchronously, so two changes a moment apart may arrive in
// the other order, and since a later push for a task replaces the one showing, the stale one would
// be what stays. So a change that no longer holds is not sent, and skipped says why, "" when it is
// sent: added, changed, done or reopened of a task gone since; done of one reopened since, or
// reopened of one done since; deleted of one back since, by an undo. One that is sent says the
// description the task has now, and a deletion the description it had.
func AsItIs(c Change, t board.Task, exists bool) (sent Change, skipped string) {
	switch {
	case c.Kind == Deleted && exists:
		return c, "the task is back"
	case c.Kind == Deleted:
		return c, ""
	case !exists:
		return c, "the task is gone"
	case c.Kind == Done && t.State != board.StateDone:
		return c, "the task is open again"
	case c.Kind == Reopened && t.State == board.StateDone:
		return c, "the task is done again"
	}
	c.Description = t.Description
	return c, ""
}
