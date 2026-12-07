// Package store reads the board from DynamoDB: one table, the user as the partition, the kind of
// item in the sort key (doc/deployment/serverless.md). Store reads the board, Writes changes it,
// Sessions keeps the website's sessions.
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
	"github.com/guhilling/ai-assisted-todolist/serverless/internal/identity"
)

// QueryAPI is the one DynamoDB call the store makes, so that tests can answer it.
type QueryAPI interface {
	Query(ctx context.Context, in *dynamodb.QueryInput, opts ...func(*dynamodb.Options)) (*dynamodb.QueryOutput, error)
}

// Store is a user's tasks in one DynamoDB table.
type Store struct {
	client QueryAPI
	table  string
	// clock is when the board is read, which a finished task past its week is no longer on
	// (#727); time.Now but in tests.
	clock func() time.Time
}

// New returns a store on the named table.
func New(client QueryAPI, table string) *Store {
	return &Store{client: client, table: table, clock: time.Now}
}

// OwnerKey is the partition key of a user's items: a hash of the email that identifies them, so
// that the table's keys, which show up in logs and metrics, carry no address. It is given the
// email their account is keyed by (Accounts.AccountEmail), which the API's caller already is; it
// hashes it as given, so that an account begun before #622 keeps the partition of its email as
// sent.
func OwnerKey(email string) string {
	return "USER#" + identity.EmailHash(email)
}

// taskItem is a task as stored.
type taskItem struct {
	ID          int64   `dynamodbav:"id"`
	Description string  `dynamodbav:"description"`
	DueDate     string  `dynamodbav:"dueDate"`
	DueTime     *string `dynamodbav:"dueTime,omitempty"`
	TimeZone    *string `dynamodbav:"timeZone,omitempty"`
	Importance  string  `dynamodbav:"importance"`
	State       string  `dynamodbav:"state"`
	// ExpiresAt is the table's TTL attribute: a week after the task was ticked done (#727), none
	// while it is open.
	ExpiresAt *int64 `dynamodbav:"expiresAt,omitempty"`
}

// live says whether the task is still there at now: not finished longer than a week. TTL takes up
// to a day or two to delete it, and the board does not wait for that.
func (it taskItem) live(now time.Time) bool {
	return it.ExpiresAt == nil || *it.ExpiresAt > now.Unix()
}

// task is the stored task as the domain's.
func (it taskItem) task() board.Task {
	return board.Task{
		ID: it.ID, Description: it.Description, DueDate: it.DueDate,
		DueTime: it.DueTime, TimeZone: it.TimeZone,
		Importance: board.Importance(it.Importance), State: board.State(it.State),
	}
}

// taskItemOf is the domain's task as stored.
func taskItemOf(t board.Task) taskItem {
	return taskItem{
		ID: t.ID, Description: t.Description, DueDate: t.DueDate,
		DueTime: t.DueTime, TimeZone: t.TimeZone,
		Importance: string(t.Importance), State: string(t.State),
	}
}

// Tasks returns every task of the user with this email, unordered: one Query on their partition,
// page after page. Only TASK# items: a draft is a DRAFT# item, no task yet, and never listed; and
// only live ones, not a finished task past its week.
func (s *Store) Tasks(ctx context.Context, email string) ([]board.Task, error) {
	in := &dynamodb.QueryInput{
		TableName:              aws.String(s.table),
		KeyConditionExpression: aws.String("PK = :pk AND begins_with(SK, :task)"),
		ExpressionAttributeValues: map[string]types.AttributeValue{
			":pk":   &types.AttributeValueMemberS{Value: OwnerKey(email)},
			":task": &types.AttributeValueMemberS{Value: "TASK#"},
		},
	}
	var tasks []board.Task
	for {
		out, err := s.client.Query(ctx, in)
		if err != nil {
			return nil, fmt.Errorf("query tasks: %w", err)
		}
		var items []taskItem
		if err := attributevalue.UnmarshalListOfMaps(out.Items, &items); err != nil {
			return nil, fmt.Errorf("read tasks: %w", err)
		}
		now := s.clock()
		for _, it := range items {
			if it.live(now) {
				tasks = append(tasks, it.task())
			}
		}
		if len(out.LastEvaluatedKey) == 0 {
			return tasks, nil
		}
		in.ExclusiveStartKey = out.LastEvaluatedKey
	}
}

// Prime makes one cheap request, for a partition no user has, so that the connection to DynamoDB
// (DNS, TLS, credentials) is opened while the function initialises. The spike's first call spent
// most of its time there, slowed by the CPU Lambda gives a small function
// (doc/deployment/serverless.md); initialisation is not slowed that way.
func (s *Store) Prime(ctx context.Context) error {
	_, err := s.client.Query(ctx, &dynamodb.QueryInput{
		TableName:              aws.String(s.table),
		KeyConditionExpression: aws.String("PK = :pk"),
		ExpressionAttributeValues: map[string]types.AttributeValue{
			":pk": &types.AttributeValueMemberS{Value: "PRIME"},
		},
		Limit: aws.Int32(1),
	})
	return err
}
