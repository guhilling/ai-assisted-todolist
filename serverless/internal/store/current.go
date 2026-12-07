package store

import (
	"context"
	"fmt"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/feature/dynamodb/attributevalue"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb/types"

	"github.com/guhilling/ai-assisted-todolist/serverless/internal/board"
)

// Current reads a task as it is now, by its owner's partition key rather than their email: what the
// push function reads before it sends a change (#277), so that what it sends still holds.
type Current struct {
	client ItemAPI
	table  string
	// clock is when the task is read, which a finished task past its week is no longer there at
	// (#727); time.Now but in tests.
	clock func() time.Time
}

// NewCurrent returns the tasks in the named table, read as they are now.
func NewCurrent(client ItemAPI, table string) *Current {
	return &Current{client: client, table: table, clock: time.Now}
}

// Task is the task id in the partition owner, strongly consistent, so that a change a moment ago
// counts; ok false when there is none, or it is a finished task past its week (#727).
func (c *Current) Task(ctx context.Context, owner string, id int64) (board.Task, bool, error) {
	out, err := c.client.GetItem(ctx, &dynamodb.GetItemInput{
		TableName: aws.String(c.table), ConsistentRead: aws.Bool(true),
		Key: map[string]types.AttributeValue{
			"PK": &types.AttributeValueMemberS{Value: owner},
			"SK": &types.AttributeValueMemberS{Value: taskSortKey(id)},
		},
	})
	if err != nil {
		return board.Task{}, false, fmt.Errorf("read the task: %w", err)
	}
	if out.Item == nil {
		return board.Task{}, false, nil
	}
	var it taskItem
	if err := attributevalue.UnmarshalMap(out.Item, &it); err != nil {
		return board.Task{}, false, fmt.Errorf("read the task: %w", err)
	}
	if !it.live(c.clock()) {
		return board.Task{}, false, nil
	}
	return it.task(), true, nil
}
