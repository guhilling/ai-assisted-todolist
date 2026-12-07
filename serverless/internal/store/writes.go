package store

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"strconv"
	"strings"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/feature/dynamodb/attributevalue"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb/types"

	"github.com/guhilling/ai-assisted-todolist/serverless/internal/board"
)

// Writes changes a user's tasks in the table: create, replace and delete (#550). Each is
// conditional on the item, so a task that is not the caller's, or not there, is not found rather
// than written, and every write stays in the caller's own partition.
type Writes struct {
	client ItemAPI
	table  string
	// clock is when a delete detaches a task's attachments, when an account begins, and when a
	// task is ticked done or found past its week (#727); time.Now but in tests. A field rather
	// than a parameter, so that Delete keeps the signature the earlier tests call; the API's clock
	// is time.Now as well.
	clock func() time.Time
}

// NewWrites returns the writes on the named table.
func NewWrites(client ItemAPI, table string) *Writes {
	return &Writes{client: client, table: table, clock: time.Now}
}

// lastTaskID is the attribute of the user's META item that counts the ids given so far. Drafts
// will take theirs from it too (#551), since a draft keeps its id when it is added.
const lastTaskID = "lastTaskId"

// taskKey is the key of the user's task with this id.
func taskKey(email string, id int64) map[string]types.AttributeValue {
	return map[string]types.AttributeValue{
		"PK": &types.AttributeValueMemberS{Value: OwnerKey(email)},
		"SK": &types.AttributeValueMemberS{Value: taskSortKey(id)},
	}
}

// taskSortKey is the sort key of the task with this id in its owner's partition.
func taskSortKey(id int64) string {
	return fmt.Sprintf("TASK#%08d", id)
}

// metaKey is the key of the user's META item, which holds their counts.
func metaKey(email string) map[string]types.AttributeValue {
	return map[string]types.AttributeValue{
		"PK": &types.AttributeValueMemberS{Value: OwnerKey(email)},
		"SK": &types.AttributeValueMemberS{Value: "META"},
	}
}

// notThere says whether a write failed its condition: the item is not, or no longer, there.
func notThere(err error) bool {
	var failed *types.ConditionalCheckFailedException
	return errors.As(err, &failed)
}

// collisionsBeforeGivingUp bounds how many ids a create steps over that are taken by tasks
// written around the count, as a script seeding tasks by hand might; normally there are none.
const collisionsBeforeGivingUp = 32

// Create stores a new task for the user, with the next id their META item gives. The two are
// separate writes rather than one transaction: the count goes up first and atomically, so an id
// is never given twice, and a create that fails after it only leaves a gap, which nothing minds.
// A deleted task's id is not given again either. An id already taken by a task written around
// the count is stepped over. board.ErrTooManyTasks when the user has board.MaxTasksPerUser.
func (w *Writes) Create(ctx context.Context, email string, t board.Task) (board.Task, error) {
	if full, err := w.full(ctx, email, w.clock()); err != nil {
		return board.Task{}, err
	} else if full {
		return board.Task{}, board.ErrTooManyTasks
	}
	for range collisionsBeforeGivingUp {
		id, err := w.nextID(ctx, email)
		if err != nil {
			return board.Task{}, err
		}
		t.ID = id
		put, err := w.newTask(email, t, w.clock())
		if err != nil {
			return board.Task{}, err
		}
		_, err = w.client.PutItem(ctx, &dynamodb.PutItemInput{
			TableName: put.TableName, Item: put.Item, ConditionExpression: put.ConditionExpression,
		})
		if notThere(err) {
			slog.WarnContext(ctx, "a task id was taken without being counted", "task", t.ID)
			continue
		}
		if err != nil {
			return board.Task{}, fmt.Errorf("write the task: %w", err)
		}
		return t, nil
	}
	return board.Task{}, errors.New("write the task: every id tried was taken")
}

// newTask is the write of the user's task t as a new item, on the condition that its id is free:
// what a create and an added draft write alike. One created done, as an undo brings a finished
// task back, goes a week after now.
func (w *Writes) newTask(email string, t board.Task, now time.Time) (*types.Put, error) {
	it := taskItemOf(t)
	it.ExpiresAt = finishedUntil(t, nil, now)
	item, err := attributevalue.MarshalMap(it)
	if err != nil {
		return nil, fmt.Errorf("write the task: %w", err)
	}
	for k, v := range taskKey(email, t.ID) {
		item[k] = v
	}
	return &types.Put{
		TableName: aws.String(w.table), Item: item,
		ConditionExpression: aws.String("attribute_not_exists(PK)"),
	}, nil
}

// nextID counts the user's next task id on their META item.
func (w *Writes) nextID(ctx context.Context, email string) (int64, error) {
	return w.next(ctx, email, lastTaskID)
}

// next counts the user's next id on the META item's attribute last.
func (w *Writes) next(ctx context.Context, email, last string) (int64, error) {
	out, err := w.client.UpdateItem(ctx, &dynamodb.UpdateItemInput{
		TableName: aws.String(w.table),
		Key:       metaKey(email),
		// The first id counted is where the account begins: createdAt, kept from then on (#553).
		UpdateExpression:         aws.String("ADD #last :one SET #created = if_not_exists(#created, :now)"),
		ExpressionAttributeNames: map[string]string{"#last": last, "#created": accountCreatedAt},
		ExpressionAttributeValues: map[string]types.AttributeValue{
			":one": &types.AttributeValueMemberN{Value: "1"}, ":now": number(w.clock().Unix())},
		ReturnValues: types.ReturnValueUpdatedNew,
	})
	if err != nil {
		return 0, fmt.Errorf("count %s: %w", last, err)
	}
	n, ok := out.Attributes[last].(*types.AttributeValueMemberN)
	if !ok {
		return 0, fmt.Errorf("count %s: no count came back", last)
	}
	id, err := strconv.ParseInt(n.Value, 10, 64)
	if err != nil {
		return 0, fmt.Errorf("count %s: %w", last, err)
	}
	return id, nil
}

// Replace sets every field of the user's task t.ID to t's, but for the due time and zone when
// keepTime is set (#497): then the stored ones stay. found is false when the user has no such
// task, and nothing is written.
func (w *Writes) Replace(ctx context.Context, email string, t board.Task, keepTime bool) (board.Task, bool, error) {
	written, _, found, err := w.ReplaceFrom(ctx, email, t, keepTime)
	return written, found, err
}

// ReplaceFrom is Replace, which also says the state the task was in before, so that a push tells
// done and reopened from any other change (#277). The task is read first: the task as written is t
// with the kept time and zone, so Replace answers with it too, and the API's answer is the same
// whether a push is sent or not. A finished task past its week is not found.
//
// Ticking a task done or reopening it changes when it goes, and its attachments with it (#727), so
// those two write one transaction with the attachments, under their version as every write to them
// is. Any other change is one update, on the condition that the task is still in the state it was
// read in; one ticked or reopened meanwhile is read again.
func (w *Writes) ReplaceFrom(ctx context.Context, email string, t board.Task, keepTime bool) (board.Task, board.State, bool, error) {
	for range draftAttempts {
		now := w.clock()
		was, found, err := w.liveTask(ctx, email, t.ID, now)
		if err != nil {
			return board.Task{}, "", false, fmt.Errorf("replace the task: %w", err)
		}
		if !found {
			return board.Task{}, "", false, nil
		}
		ends := finishedUntil(t, &was, now)
		var written bool
		if sameTime(ends, was.ExpiresAt) {
			written, err = w.update(ctx, email, t, keepTime, was, ends, now)
		} else {
			written, err = w.retime(ctx, email, t, keepTime, was, ends, now)
		}
		if err != nil {
			return board.Task{}, "", false, fmt.Errorf("replace the task: %w", err)
		}
		if written {
			if keepTime {
				t.DueTime, t.TimeZone = was.DueTime, was.TimeZone
			}
			return t, board.State(was.State), true, nil
		}
		// Ticked, reopened, deleted or past its week since it was read: the next read says which.
		if err := pause(ctx); err != nil {
			return board.Task{}, "", false, err
		}
	}
	return board.Task{}, "", false, errors.New("replace the task: lost every race for the count")
}

// update writes a change that leaves when the task goes as it is; written is false when the task
// is no longer in the state was it was read in.
func (w *Writes) update(ctx context.Context, email string, t board.Task, keepTime bool, was taskItem,
	ends *int64, now time.Time) (bool, error) {
	u := w.replacement(email, t, keepTime, was, ends, now)
	_, err := w.client.UpdateItem(ctx, &dynamodb.UpdateItemInput{
		TableName: u.TableName, Key: u.Key, UpdateExpression: u.UpdateExpression,
		ConditionExpression: u.ConditionExpression, ExpressionAttributeNames: u.ExpressionAttributeNames,
		ExpressionAttributeValues: u.ExpressionAttributeValues,
	})
	if notThere(err) {
		return false, nil
	}
	return err == nil, err
}

// retime writes a change that ticks the task done or reopens it, with the expiry ends, in one
// transaction with its attachments' expiries; written is false when the attachments' version, or
// the task's state was, changed since they were read.
func (w *Writes) retime(ctx context.Context, email string, t board.Task, keepTime bool, was taskItem,
	ends *int64, now time.Time) (bool, error) {
	state, err := w.readAttachments(ctx, email, nil)
	if err != nil {
		return false, err
	}
	items := []types.TransactWriteItem{{Update: w.replacement(email, t, keepTime, was, ends, now)},
		w.bump(email, state.version)}
	for _, it := range state.items {
		if it.live(now) && it.on(t.ID) && !sameTime(it.ExpiresAt, it.expiry(aws.ToInt64(ends))) {
			items = append(items, w.reexpire(email, it, aws.ToInt64(ends), now, nil,
				map[string]types.AttributeValue{}, nil))
		}
	}
	reasons, err := w.transact(ctx, items...)
	return err == nil && reasons == nil, err
}

// finishedUntil is when the task t, which was was before (nil for a new one), goes: a week after
// it was ticked done, the day it had if it was done already, and never while it is open (#727).
func finishedUntil(t board.Task, was *taskItem, now time.Time) *int64 {
	if t.State != board.StateDone {
		return nil
	}
	if was != nil && board.State(was.State) == board.StateDone && was.ExpiresAt != nil {
		return was.ExpiresAt
	}
	ends := now.Add(board.FinishedLifetime).Unix()
	return &ends
}

// text is s as a DynamoDB string, or nil for none.
func text(s *string) types.AttributeValue {
	if s == nil {
		return nil
	}
	return &types.AttributeValueMemberS{Value: *s}
}

// sameTime says whether two expiries are the same, both none included.
func sameTime(a, b *int64) bool {
	return (a == nil && b == nil) || (a != nil && b != nil && *a == *b)
}

// liveTask reads the user's task id, strongly consistent; found is false when there is none, or
// it is past its week.
func (w *Writes) liveTask(ctx context.Context, email string, id int64, now time.Time) (taskItem, bool, error) {
	out, err := w.client.GetItem(ctx, &dynamodb.GetItemInput{
		TableName: aws.String(w.table), Key: taskKey(email, id), ConsistentRead: aws.Bool(true),
	})
	if err != nil {
		return taskItem{}, false, fmt.Errorf("read the task: %w", err)
	}
	if len(out.Item) == 0 {
		return taskItem{}, false, nil
	}
	var it taskItem
	if err := attributevalue.UnmarshalMap(out.Item, &it); err != nil {
		return taskItem{}, false, fmt.Errorf("read the task: %w", err)
	}
	return it, it.live(now), nil
}

// replacement is the update a replace writes, with the task's expiry ends (nil: none), on the
// condition that the task is there, not past its week, and still as was was read: its state, its
// expiry, and, when it keeps them, its time and zone. So a replace never writes over a change it
// did not see, a tick's new expiry or a time another device set, and answers with what it kept.
func (w *Writes) replacement(email string, t board.Task, keepTime bool, was taskItem, ends *int64,
	now time.Time) *types.Update {
	set := "SET #description = :d, #dueDate = :dd, #importance = :i, #state = :s"
	// Every name through a placeholder: DynamoDB reserves several, state and timeZone among them.
	names := map[string]string{"#description": "description", "#dueDate": "dueDate",
		"#importance": "importance", "#state": "state"}
	values := map[string]types.AttributeValue{
		":d":   &types.AttributeValueMemberS{Value: t.Description},
		":dd":  &types.AttributeValueMemberS{Value: t.DueDate},
		":i":   &types.AttributeValueMemberS{Value: string(t.Importance)},
		":s":   &types.AttributeValueMemberS{Value: string(t.State)},
		":now": number(now.Unix()),
		":was": &types.AttributeValueMemberS{Value: was.State},
	}
	var remove []string
	field := func(name string, v *string) {
		names["#"+name] = name
		if v == nil {
			remove = append(remove, "#"+name)
			return
		}
		set += ", #" + name + " = :" + name
		values[":"+name] = &types.AttributeValueMemberS{Value: *v}
	}
	condition := liveCondition + " AND #state = :was"
	unchanged := func(name, placeholder string, v types.AttributeValue) {
		if v == nil {
			condition += " AND attribute_not_exists(" + name + ")"
			return
		}
		condition += " AND " + name + " = " + placeholder
		values[placeholder] = v
	}
	if keepTime {
		names["#dueTime"], names["#timeZone"] = "dueTime", "timeZone"
		unchanged("#dueTime", ":wasTime", text(was.DueTime))
		unchanged("#timeZone", ":wasZone", text(was.TimeZone))
	} else {
		field("dueTime", t.DueTime)
		field("timeZone", t.TimeZone)
	}
	if was.ExpiresAt != nil {
		unchanged("expiresAt", ":wasExpires", number(*was.ExpiresAt))
	} else {
		unchanged("expiresAt", "", nil)
	}
	if ends != nil {
		set += ", expiresAt = :expires"
		values[":expires"] = number(*ends)
	} else {
		remove = append(remove, "expiresAt")
	}
	expr := set
	if len(remove) > 0 {
		expr += " REMOVE " + strings.Join(remove, ", ")
	}
	return &types.Update{
		TableName:                 aws.String(w.table),
		Key:                       taskKey(email, t.ID),
		UpdateExpression:          aws.String(expr),
		ConditionExpression:       aws.String(condition),
		ExpressionAttributeNames:  names,
		ExpressionAttributeValues: values,
	}
}

// Delete deletes the user's task with this id; found is false when they have none, or it is a
// finished task past its week (#727). Its attachments are detached in the same transaction rather
// than deleted, and kept for the undo window (D3 on #204): the board's undo re-creates the task
// and names them.
func (w *Writes) Delete(ctx context.Context, email string, id int64) (bool, error) {
	for range draftAttempts {
		now := w.clock()
		state, err := w.readAttachments(ctx, email, nil)
		if err != nil {
			return false, err
		}
		items := append([]types.TransactWriteItem{
			{Delete: &types.Delete{TableName: aws.String(w.table), Key: taskKey(email, id),
				ConditionExpression:       aws.String(liveCondition),
				ExpressionAttributeValues: map[string]types.AttributeValue{":now": number(now.Unix())}}},
			w.bump(email, state.version),
		}, w.detach(email, state, id, now)...)
		reasons, err := w.transact(ctx, items...)
		switch {
		case err != nil:
			return false, fmt.Errorf("delete the task: %w", err)
		case reasons == nil:
			return true, nil
		case failed(reasons, 0):
			return false, nil
		}
		if err := pause(ctx); err != nil {
			return false, err
		}
	}
	return false, errors.New("delete the task: lost every race for the count")
}

// DeleteTask is Delete, which also says the task it deleted, so that a push names it (#277). A
// transaction returns nothing of what it deletes, so the task is read first, strongly consistent:
// one read more than a delete, and only where pushes are sent. A task the read found none of, one
// that came about just after it, is deleted all the same and named as the zero Task.
func (w *Writes) DeleteTask(ctx context.Context, email string, id int64) (board.Task, bool, error) {
	out, err := w.client.GetItem(ctx, &dynamodb.GetItemInput{
		TableName: aws.String(w.table), Key: taskKey(email, id), ConsistentRead: aws.Bool(true),
	})
	if err != nil {
		return board.Task{}, false, fmt.Errorf("read the task to delete: %w", err)
	}
	var it taskItem
	if err := attributevalue.UnmarshalMap(out.Item, &it); err != nil {
		return board.Task{}, false, fmt.Errorf("read the task to delete: %w", err)
	}
	found, err := w.Delete(ctx, email, id)
	if err != nil || !found {
		return board.Task{}, false, err
	}
	return it.task(), true, nil
}

// full says whether the user has board.MaxTasksPerUser tasks already (#607) at now, counted from
// their live TASK# items, read strongly consistent: a finished task past its week counts no more
// (#727). The count and the write are not one transaction: creates at the same moment may each find
// one place left and pass it by a few, which a limit against a script filling the table at will
// can afford.
func (w *Writes) full(ctx context.Context, email string, now time.Time) (bool, error) {
	var count int32
	var start map[string]types.AttributeValue
	for {
		out, err := w.client.Query(ctx, &dynamodb.QueryInput{
			TableName:              aws.String(w.table),
			KeyConditionExpression: aws.String("PK = :pk AND begins_with(SK, :task)"),
			FilterExpression:       aws.String(notExpired),
			ExpressionAttributeValues: map[string]types.AttributeValue{
				":pk":   &types.AttributeValueMemberS{Value: OwnerKey(email)},
				":task": &types.AttributeValueMemberS{Value: "TASK#"},
				":now":  number(now.Unix()),
			},
			Select:            types.SelectCount,
			ConsistentRead:    aws.Bool(true),
			ExclusiveStartKey: start,
		})
		if err != nil {
			return false, fmt.Errorf("count the tasks: %w", err)
		}
		count += out.Count
		if count >= board.MaxTasksPerUser || out.LastEvaluatedKey == nil {
			return count >= board.MaxTasksPerUser, nil
		}
		start = out.LastEvaluatedKey
	}
}

// StartFinishedWeeks starts the week of the user's tasks that were ticked done before a finished
// task went after a week (#727), and so have no expiresAt: Gunnar's choice is that it starts when
// their owner's board is next read. One Query, filtered to those tasks, then the replace that
// ticking a task done is, for each. Once no account has such a task left, this can go.
func (w *Writes) StartFinishedWeeks(ctx context.Context, email string) error {
	in := &dynamodb.QueryInput{
		TableName:                aws.String(w.table),
		KeyConditionExpression:   aws.String("PK = :pk AND begins_with(SK, :task)"),
		FilterExpression:         aws.String("#state = :done AND attribute_not_exists(expiresAt)"),
		ExpressionAttributeNames: map[string]string{"#state": "state"},
		ExpressionAttributeValues: map[string]types.AttributeValue{
			":pk":   &types.AttributeValueMemberS{Value: OwnerKey(email)},
			":task": &types.AttributeValueMemberS{Value: "TASK#"},
			":done": &types.AttributeValueMemberS{Value: string(board.StateDone)},
		},
	}
	for {
		out, err := w.client.Query(ctx, in)
		if err != nil {
			return fmt.Errorf("find tasks finished without a week: %w", err)
		}
		var items []taskItem
		if err := attributevalue.UnmarshalListOfMaps(out.Items, &items); err != nil {
			return fmt.Errorf("read tasks finished without a week: %w", err)
		}
		for _, it := range items {
			// As stored, its time and zone too: only the week is new.
			if _, _, _, err := w.ReplaceFrom(ctx, email, it.task(), true); err != nil {
				return err
			}
			slog.InfoContext(ctx, "a task finished before #727 starts its week", "task", it.ID)
		}
		if len(out.LastEvaluatedKey) == 0 {
			return nil
		}
		in.ExclusiveStartKey = out.LastEvaluatedKey
	}
}
