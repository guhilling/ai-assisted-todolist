package store

import (
	"context"
	"testing"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
)

func TestATaskIsReadAsItIsNowByItsOwnersPartitionKey(t *testing.T) {
	// What the push function reads before it sends (#277); it knows the owner by the key alone.
	client, table := localTable(t)
	w, current := NewWrites(client, table), NewCurrent(client, table)
	ctx := context.Background()
	mine, _ := w.Create(ctx, one, newTask("Buy milk"))
	theirs, _ := w.Create(ctx, two, newTask("Theirs"))

	got, ok, err := current.Task(ctx, OwnerKey(one), mine.ID)
	if err != nil || !ok || got != mine {
		t.Errorf("%+v, %v, %v; want %+v", got, ok, err, mine)
	}
	if _, ok, err := current.Task(ctx, OwnerKey(one), theirs.ID+100); ok || err != nil {
		t.Errorf("no such task: %v, %v", ok, err)
	}
	if found, _ := w.Delete(ctx, one, mine.ID); !found {
		t.Fatal("not deleted")
	}
	if _, ok, err := current.Task(ctx, OwnerKey(one), mine.ID); ok || err != nil {
		t.Errorf("deleted: %v, %v", ok, err)
	}
}

// recordsGets records the GetItems it is asked, and finds nothing.
type recordsGets struct {
	ItemAPI
	gets []*dynamodb.GetItemInput
}

func (r *recordsGets) GetItem(_ context.Context, in *dynamodb.GetItemInput, _ ...func(*dynamodb.Options)) (*dynamodb.GetItemOutput, error) {
	r.gets = append(r.gets, in)
	return &dynamodb.GetItemOutput{}, nil
}

func TestATaskForAPushIsReadStronglyConsistent(t *testing.T) {
	// A change a moment ago must count, or the push would be judged by the task before it.
	r := &recordsGets{}

	if _, _, err := NewCurrent(r, "taskfest-test").Task(context.Background(), OwnerKey(one), 7); err != nil {
		t.Fatal(err)
	}

	if len(r.gets) != 1 || !aws.ToBool(r.gets[0].ConsistentRead) {
		t.Errorf("gets %+v; want one, strongly consistent", r.gets)
	}
}
