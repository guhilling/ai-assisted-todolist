package store

import (
	"context"
	"testing"

	"github.com/aws/aws-sdk-go-v2/service/dynamodb"

	"github.com/guhilling/ai-assisted-todolist/serverless/internal/board"
)

// missesReads is a table whose GetItem finds nothing, as when a task comes about between the read
// and the delete.
type missesReads struct{ ItemAPI }

func (missesReads) GetItem(context.Context, *dynamodb.GetItemInput, ...func(*dynamodb.Options)) (*dynamodb.GetItemOutput, error) {
	return &dynamodb.GetItemOutput{}, nil
}

func TestADeleteWhoseReadFoundNothingStillDeletesAndNamesNoTask(t *testing.T) {
	// The delete stands and is answered as ever; the API pushes nothing for the zero task (#277).
	client, table := localTable(t)
	w, s := NewWrites(client, table), New(client, table)
	ctx := context.Background()
	created, _ := w.Create(ctx, one, newTask("Came about just now"))

	got, found, err := NewWrites(missesReads{client}, table).DeleteTask(ctx, one, created.ID)

	if err != nil || !found {
		t.Fatalf("found %v, %v", found, err)
	}
	if got != (board.Task{}) {
		t.Errorf("named %+v; want the zero task", got)
	}
	if len(boardOf(t, s, one)) != 0 {
		t.Error("the task is still there")
	}
}
