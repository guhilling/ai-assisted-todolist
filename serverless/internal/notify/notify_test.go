package notify

import (
	"context"
	"encoding/json"
	"errors"
	"testing"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/lambda"
	"github.com/aws/aws-sdk-go-v2/service/lambda/types"

	"github.com/guhilling/ai-assisted-todolist/serverless/internal/push"
	"github.com/guhilling/ai-assisted-todolist/serverless/internal/store"
)

// memLambda records the invocations it is given, and answers each with status, or fails.
type memLambda struct {
	invoked []*lambda.InvokeInput
	status  int32
	failing error
}

func (m *memLambda) Invoke(_ context.Context, in *lambda.InvokeInput, _ ...func(*lambda.Options)) (*lambda.InvokeOutput, error) {
	m.invoked = append(m.invoked, in)
	if m.failing != nil {
		return nil, m.failing
	}
	return &lambda.InvokeOutput{StatusCode: m.status}, nil
}

const alice = "taskfest-test-one@example.com"

func TestAChangeInvokesThePushFunctionWithoutWaitingForIt(t *testing.T) {
	fn := &memLambda{status: 202}
	n := New(fn, "taskfest-qa-push:live")
	change := push.Change{TaskID: 7, Kind: push.Done, Description: "Buy milk", ExceptSession: "f00"}

	if err := n.Notify(context.Background(), alice, change); err != nil {
		t.Fatal(err)
	}

	if len(fn.invoked) != 1 {
		t.Fatalf("invoked %d times", len(fn.invoked))
	}
	in := fn.invoked[0]
	if aws.ToString(in.FunctionName) != "taskfest-qa-push:live" || in.InvocationType != types.InvocationTypeEvent {
		t.Errorf("invoked %s as %s; want the push function, asynchronously", aws.ToString(in.FunctionName), in.InvocationType)
	}
	var got push.Event
	if err := json.Unmarshal(in.Payload, &got); err != nil {
		t.Fatal(err)
	}
	// The owner by their partition key: the event carries no email.
	if want := (push.Event{Owner: store.OwnerKey(alice), Change: change}); got != want {
		t.Errorf("event %+v; want %+v", got, want)
	}
}

func TestAnInvocationThatFailsIsAnError(t *testing.T) {
	for name, fn := range map[string]*memLambda{
		"refused":          {failing: errors.New("throttled")},
		"not queued (200)": {status: 200},
	} {
		if err := New(fn, "push").Notify(context.Background(), alice, push.Change{TaskID: 7, Kind: push.Added}); err == nil {
			t.Errorf("%s: no error", name)
		}
	}
}

func TestAnInvocationIsBoundInTime(t *testing.T) {
	// The request waits for it; a Lambda API that does not answer must not hold it for long.
	fn := &deadlineLambda{}

	_ = New(fn, "push").Notify(context.Background(), alice, push.Change{TaskID: 7, Kind: push.Added})

	if !fn.hadDeadline {
		t.Error("invoked without a deadline")
	}
}

type deadlineLambda struct{ hadDeadline bool }

func (d *deadlineLambda) Invoke(ctx context.Context, _ *lambda.InvokeInput, _ ...func(*lambda.Options)) (*lambda.InvokeOutput, error) {
	_, d.hadDeadline = ctx.Deadline()
	return &lambda.InvokeOutput{StatusCode: 202}, nil
}
