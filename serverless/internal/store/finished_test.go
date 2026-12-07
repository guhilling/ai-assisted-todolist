package store

import (
	"context"
	"testing"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb/types"

	"github.com/guhilling/ai-assisted-todolist/serverless/internal/board"
)

// A finished task deletes itself a week after it was ticked done (#727): the task and its
// attachments get one expiresAt, the table's TTL attribute, and reopening the task takes it away.

func taskExpiresAt(t *testing.T, client *dynamodb.Client, table, email string, id int64) string {
	t.Helper()
	out, err := client.GetItem(context.Background(), &dynamodb.GetItemInput{
		TableName: aws.String(table), Key: taskKey(email, id)})
	if err != nil {
		t.Fatal(err)
	}
	n, ok := out.Item["expiresAt"].(*types.AttributeValueMemberN)
	if !ok {
		return ""
	}
	return n.Value
}

func done(task board.Task) board.Task {
	task.State = board.StateDone
	return task
}

func open(task board.Task) board.Task {
	task.State = board.StateTodo
	return task
}

func at(w *Writes, now time.Time) { w.clock = func() time.Time { return now } }

func TestATaskTickedDoneExpiresAWeekLaterAndReopenedStaysForGood(t *testing.T) {
	client, table := localTable(t)
	w := NewWrites(client, table)
	ctx := context.Background()
	task, _ := w.Create(ctx, one, newTask("Pay the bill"))
	if got := taskExpiresAt(t, client, table, one, task.ID); got != "" {
		t.Fatalf("an open task expires at %s", got)
	}

	at(w, started)
	if _, found, err := w.Replace(ctx, one, done(task), false); !found || err != nil {
		t.Fatalf("done: %v, %v", found, err)
	}
	if got := taskExpiresAt(t, client, table, one, task.ID); got != unix(started.Add(board.FinishedLifetime)) {
		t.Errorf("a finished task expires at %q", got)
	}

	at(w, started.Add(time.Hour))
	if _, found, err := w.Replace(ctx, one, open(task), false); !found || err != nil {
		t.Fatalf("reopen: %v, %v", found, err)
	}
	if got := taskExpiresAt(t, client, table, one, task.ID); got != "" {
		t.Errorf("a reopened task expires at %s", got)
	}
}

func TestEditingAFinishedTaskKeepsTheDayItGoes(t *testing.T) {
	client, table := localTable(t)
	w := NewWrites(client, table)
	ctx := context.Background()
	task, _ := w.Create(ctx, one, newTask("Pay the bill"))
	at(w, started)
	_, _, _ = w.Replace(ctx, one, done(task), false)

	at(w, started.Add(48*time.Hour))
	edited := done(task)
	edited.Description = "Pay the electricity bill"
	if _, found, err := w.Replace(ctx, one, edited, false); !found || err != nil {
		t.Fatalf("edit: %v, %v", found, err)
	}

	// The week counts from when it was ticked, not from the last edit.
	if got := taskExpiresAt(t, client, table, one, task.ID); got != unix(started.Add(board.FinishedLifetime)) {
		t.Errorf("an edited finished task expires at %q", got)
	}
}

func TestAFinishedTasksAttachmentsGoWithItAndStayWhenItIsReopened(t *testing.T) {
	client, table := localTable(t)
	w := NewWrites(client, table)
	ctx := context.Background()
	task, _ := w.Create(ctx, one, newTask("Pay the bill"))
	before := attach(t, w, one, task.ID, link("The invoice"), started)

	at(w, started)
	_, _, _ = w.Replace(ctx, one, done(task), false)
	if got := expiresAt(t, client, table, one, before.ID); got != unix(started.Add(board.FinishedLifetime)) {
		t.Errorf("an attachment of a finished task expires at %q", got)
	}
	// One attached once it is finished goes with it as well.
	after := attach(t, w, one, task.ID, link("The receipt"), started.Add(time.Hour))
	if got := expiresAt(t, client, table, one, after.ID); got != unix(started.Add(board.FinishedLifetime)) {
		t.Errorf("an attachment added to a finished task expires at %q", got)
	}

	at(w, started.Add(2*time.Hour))
	_, _, _ = w.Replace(ctx, one, open(task), false)
	for _, a := range []board.Attachment{before, after} {
		if got := expiresAt(t, client, table, one, a.ID); got != "" {
			t.Errorf("attachment %d of a reopened task expires at %s", a.ID, got)
		}
	}
}

func TestAFinishedTaskPastItsWeekIsGoneBeforeTTLDeletesIt(t *testing.T) {
	// TTL takes up to a day or two; the board does not wait for it.
	client, table := localTable(t)
	w, s := NewWrites(client, table), New(client, table)
	ctx := context.Background()
	task, _ := w.Create(ctx, one, newTask("Pay the bill"))
	kept, _ := w.Create(ctx, one, newTask("Still open"))
	a := attach(t, w, one, task.ID, link("The invoice"), started)
	at(w, started)
	_, _, _ = w.Replace(ctx, one, done(task), false)

	later := started.Add(board.FinishedLifetime + time.Second)
	at(w, later)
	s.clock = func() time.Time { return later }

	if got := boardOf(t, s, one); len(got) != 1 || got[kept.ID].ID != kept.ID {
		t.Errorf("the board %+v", got)
	}
	if got := attachmentsOn(t, s, one, task.ID, later); len(got) != 0 {
		t.Errorf("its attachments %+v", got)
	}
	if _, found, err := w.Replace(ctx, one, open(task), false); found || err != nil {
		t.Errorf("reopened after its week: %v, %v", found, err)
	}
	if found, err := w.Delete(ctx, one, task.ID); found || err != nil {
		t.Errorf("deleted after its week: %v, %v", found, err)
	}
	if _, err := w.Attach(ctx, one, task.ID, link("Too late"), later); err != board.ErrNotFound {
		t.Errorf("attached after its week: %v", err)
	}
	if got := expiresAt(t, client, table, one, a.ID); got != unix(started.Add(board.FinishedLifetime)) {
		t.Errorf("its attachment expires at %q", got)
	}
}

func TestAFinishedTaskPastItsWeekNoLongerCountsTowardsTheLimit(t *testing.T) {
	client, table := localTable(t)
	w := NewWrites(client, table)
	ctx := context.Background()
	task, _ := w.Create(ctx, one, newTask("Pay the bill"))
	at(w, started)
	_, _, _ = w.Replace(ctx, one, done(task), false)
	for i := range board.MaxTasksPerUser - 1 {
		put(t, client, table, map[string]any{"PK": OwnerKey(one), "SK": taskSortKey(int64(1_000_000 + i))})
	}
	if _, err := w.Create(ctx, one, newTask("One too many")); err != board.ErrTooManyTasks {
		t.Fatalf("within its week: %v", err)
	}

	at(w, started.Add(board.FinishedLifetime+time.Second))
	if _, err := w.Create(ctx, one, newTask("In its place")); err != nil {
		t.Errorf("after its week: %v", err)
	}
}

func TestATaskCreatedDoneGoesAWeekLaterWithTheAttachmentsItsUndoBringsBack(t *testing.T) {
	// A finished task deleted by mistake comes back finished, through its undo, for a week more.
	client, table := localTable(t)
	w := NewWrites(client, table)
	ctx := context.Background()
	task, _ := w.Create(ctx, one, newTask("Pay the bill"))
	a := attach(t, w, one, task.ID, link("The invoice"), started)
	at(w, started)
	_, _, _ = w.Replace(ctx, one, done(task), false)
	_, _ = w.Delete(ctx, one, task.ID)

	undone := started.Add(time.Minute)
	at(w, undone)
	restored, err := w.Create(ctx, one, done(newTask("Pay the bill")))
	if err != nil {
		t.Fatal(err)
	}
	if err := w.Reattach(ctx, one, restored.ID, []int64{a.ID}, undone); err != nil {
		t.Fatal(err)
	}

	if got := taskExpiresAt(t, client, table, one, restored.ID); got != unix(undone.Add(board.FinishedLifetime)) {
		t.Errorf("the restored task expires at %q", got)
	}
	if got := expiresAt(t, client, table, one, a.ID); got != unix(undone.Add(board.FinishedLifetime)) {
		t.Errorf("its attachment expires at %q", got)
	}
}

func TestADraftAddedDoneGoesAWeekLaterWithItsAttachments(t *testing.T) {
	client, table := localTable(t)
	w := NewWrites(client, table)
	ctx := context.Background()
	draft := startDraft(t, w, one, started)
	a := attach(t, w, one, draft, link("The invoice"), started.Add(time.Minute))

	addedAt := started.Add(2 * time.Minute)
	at(w, addedAt)
	if _, found, err := w.AddDraft(ctx, one, withID(done(newTask("Paid the bill")), draft), addedAt); !found || err != nil {
		t.Fatalf("add: %v, %v", found, err)
	}

	if got := taskExpiresAt(t, client, table, one, draft); got != unix(addedAt.Add(board.FinishedLifetime)) {
		t.Errorf("the task expires at %q", got)
	}
	if got := expiresAt(t, client, table, one, a.ID); got != unix(addedAt.Add(board.FinishedLifetime)) {
		t.Errorf("its attachment expires at %q", got)
	}
}

func TestAnEditThatNeitherTicksNorReopensLeavesTheAttachmentsAlone(t *testing.T) {
	// Only ticking and reopening change the attachments' expiry; any other edit stays one update,
	// and races no upload for the attachments' version.
	client, table := localTable(t)
	w := NewWrites(client, table)
	ctx := context.Background()
	task, _ := w.Create(ctx, one, newTask("Pay the bill"))
	attach(t, w, one, task.ID, link("The invoice"), started)
	before, err := w.attachmentsVersionOf(ctx, one)
	if err != nil {
		t.Fatal(err)
	}

	edited := task
	edited.Description = "Pay the electricity bill"
	if _, found, err := w.Replace(ctx, one, edited, false); !found || err != nil {
		t.Fatalf("edit: %v, %v", found, err)
	}

	after, _ := w.attachmentsVersionOf(ctx, one)
	if !sameTime(before, after) {
		t.Errorf("the attachments' version went from %d to %d", *before, *after)
	}
	if got := boardOf(t, New(client, table), one)[task.ID].Description; got != edited.Description {
		t.Errorf("the description is %q", got)
	}
}

func TestAPushReadsAFinishedTaskPastItsWeekAsGone(t *testing.T) {
	client, table := localTable(t)
	w, c := NewWrites(client, table), NewCurrent(client, table)
	ctx := context.Background()
	task, _ := w.Create(ctx, one, newTask("Pay the bill"))
	at(w, started)
	_, _, _ = w.Replace(ctx, one, done(task), false)

	c.clock = func() time.Time { return started.Add(board.FinishedLifetime - time.Second) }
	if _, ok, err := c.Task(ctx, OwnerKey(one), task.ID); !ok || err != nil {
		t.Fatalf("within its week: %v, %v", ok, err)
	}
	c.clock = func() time.Time { return started.Add(board.FinishedLifetime + time.Second) }
	if _, ok, err := c.Task(ctx, OwnerKey(one), task.ID); ok || err != nil {
		t.Errorf("after its week: %v, %v", ok, err)
	}
}

func TestATaskFinishedBeforeTheWeekExistedStartsItWhenTheBoardIsRead(t *testing.T) {
	// Tasks ticked done before #727 have no expiresAt; Gunnar's choice is that their week starts
	// the first time their owner's board is read.
	client, table := localTable(t)
	w := NewWrites(client, table)
	ctx := context.Background()
	old, _ := w.Create(ctx, one, newTask("Done long ago"))
	a := attach(t, w, one, old.ID, link("The invoice"), started)
	openOne, _ := w.Create(ctx, one, newTask("Still open"))
	put(t, client, table, map[string]any{"PK": OwnerKey(one), "SK": taskSortKey(old.ID), "id": old.ID,
		"description": "Done long ago", "dueDate": "2099-11-30", "importance": "MEDIUM", "state": "DONE"})

	at(w, started)
	if err := w.StartFinishedWeeks(ctx, one); err != nil {
		t.Fatal(err)
	}
	if got := taskExpiresAt(t, client, table, one, old.ID); got != unix(started.Add(board.FinishedLifetime)) {
		t.Errorf("the old finished task expires at %q", got)
	}
	if got := expiresAt(t, client, table, one, a.ID); got != unix(started.Add(board.FinishedLifetime)) {
		t.Errorf("its attachment expires at %q", got)
	}
	if got := taskExpiresAt(t, client, table, one, openOne.ID); got != "" {
		t.Errorf("an open task expires at %s", got)
	}

	// Once started, the week stays as it is.
	at(w, started.Add(time.Hour))
	if err := w.StartFinishedWeeks(ctx, one); err != nil {
		t.Fatal(err)
	}
	if got := taskExpiresAt(t, client, table, one, old.ID); got != unix(started.Add(board.FinishedLifetime)) {
		t.Errorf("read again, it expires at %q", got)
	}
}

// interleaving lets another device's change land just before a replace's single UpdateItem.
type interleaving struct {
	ItemAPI
	before func()
}

func (c *interleaving) UpdateItem(ctx context.Context, in *dynamodb.UpdateItemInput, opts ...func(*dynamodb.Options)) (*dynamodb.UpdateItemOutput, error) {
	if c.before != nil {
		hook := c.before
		c.before = nil
		hook()
	}
	return c.ItemAPI.UpdateItem(ctx, in, opts...)
}

func TestAnEditDoesNotWriteBackTheDayOfATaskFinishedAgainMeanwhile(t *testing.T) {
	client, table := localTable(t)
	other := NewWrites(client, table)
	racing := &interleaving{ItemAPI: client}
	w := NewWrites(racing, table)
	ctx := context.Background()
	task, _ := other.Create(ctx, one, newTask("Pay the bill"))
	a := attach(t, other, one, task.ID, link("The invoice"), started)
	at(other, started)
	_, _, _ = other.Replace(ctx, one, done(task), false)

	again := started.Add(2 * time.Hour)
	racing.before = func() {
		at(other, again)
		_, _, _ = other.Replace(ctx, one, open(task), false)
		_, _, _ = other.Replace(ctx, one, done(task), false)
	}
	at(w, started.Add(time.Hour))
	edited := done(task)
	edited.Description = "Pay the electricity bill"
	if _, found, err := w.Replace(ctx, one, edited, false); !found || err != nil {
		t.Fatalf("edit: %v, %v", found, err)
	}

	want := unix(again.Add(board.FinishedLifetime))
	if got := taskExpiresAt(t, client, table, one, task.ID); got != want {
		t.Errorf("the task expires at %q, not %s", got, want)
	}
	if got := expiresAt(t, client, table, one, a.ID); got != want {
		t.Errorf("its attachment expires at %q, not %s", got, want)
	}
}

func TestAnEditThatKeepsTheTimeAnswersWithTheTimeItKept(t *testing.T) {
	client, table := localTable(t)
	other := NewWrites(client, table)
	racing := &interleaving{ItemAPI: client}
	w := NewWrites(racing, table)
	ctx := context.Background()
	eight, nine, zone := "08:00", "09:00", "Europe/Berlin"
	task := newTask("Stand-up")
	task.DueTime, task.TimeZone = &eight, &zone
	task, _ = other.Create(ctx, one, task)

	racing.before = func() {
		moved := task
		moved.DueTime = &nine
		_, _, _ = other.Replace(ctx, one, moved, false)
	}
	edited := task
	edited.Description = "Stand-up notes"
	edited.DueTime, edited.TimeZone = nil, nil
	got, found, err := w.Replace(ctx, one, edited, true)

	if !found || err != nil {
		t.Fatalf("edit: %v, %v", found, err)
	}
	if got.DueTime == nil || *got.DueTime != nine {
		t.Errorf("answered with the time %v, not the 09:00 it kept", got.DueTime)
	}
}
