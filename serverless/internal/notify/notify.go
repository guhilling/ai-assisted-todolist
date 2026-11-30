// Package notify hands each change to a task to the push function (#277), which sends it to the
// owner's other devices: one asynchronous invocation of Lambda per change, so that the request
// does not wait for Apple's and Google's push services. It is the one place Lambda's Invoke
// appears; what a push says and to whom is internal/push's.
package notify

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/lambda"
	"github.com/aws/aws-sdk-go-v2/service/lambda/types"

	"github.com/guhilling/ai-assisted-todolist/serverless/internal/push"
	"github.com/guhilling/ai-assisted-todolist/serverless/internal/store"
)

// timeout bounds one invocation, its retries included: the request waits for it, and queueing an
// event takes Lambda milliseconds.
const timeout = 2 * time.Second

// API is the one Lambda call this package makes.
type API interface {
	Invoke(ctx context.Context, in *lambda.InvokeInput, opts ...func(*lambda.Options)) (*lambda.InvokeOutput, error)
}

// Notifier invokes the push function, by name, for each change it is told of: api.Server's
// Notifier.
type Notifier struct {
	client   API
	function string
}

// New returns the Notifier that invokes function, a name, an ARN or either with an alias.
func New(client API, function string) *Notifier {
	return &Notifier{client: client, function: function}
}

// Notify queues the push event for c, a change to a task of the account keyed by email, which the
// event names by its partition key alone. Lambda answers 202 once the event is queued; anything
// else is an error.
func (n *Notifier) Notify(ctx context.Context, email string, c push.Change) error {
	payload, err := json.Marshal(push.Event{Owner: store.OwnerKey(email), Change: c})
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	out, err := n.client.Invoke(ctx, &lambda.InvokeInput{
		FunctionName: aws.String(n.function), InvocationType: types.InvocationTypeEvent, Payload: payload,
	})
	if err != nil {
		return fmt.Errorf("invoke the push function: %w", err)
	}
	if out.StatusCode != http.StatusAccepted {
		return fmt.Errorf("invoke the push function: answered %d, not 202", out.StatusCode)
	}
	return nil
}
