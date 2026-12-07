package board

import (
	"errors"
	"time"
)

// MaxTasksPerUser is how many tasks one user may have: Gunnar's choice on #607, for the website
// open to everyone. Drafts and attachments had limits of their own (MaxOpenDrafts, MaxPerUser);
// tasks had none, and one account could grow the table at will. Far above what a person keeps.
const MaxTasksPerUser = 500

// FinishedLifetime is how long a task lasts once it is ticked done: Gunnar's choice on #727, one
// week, for everyone. Reopening it within the week keeps it for good; editing it changes nothing.
// Its attachments go with it.
const FinishedLifetime = 7 * 24 * time.Hour

// ErrTooManyTasks is a create, or a draft added, refused because the user has MaxTasksPerUser
// tasks already: understood and refused, as a draft beyond its limit is, not a failure.
var ErrTooManyTasks = errors.New("the user has the most tasks they may have")
