package notify

import (
	"context"
	"testing"
	"time"

	"github.com/aws/aws-sdk-go-v2/service/lambda"

	"github.com/guhilling/ai-assisted-todolist/serverless/internal/push"
)

// optionsLambda records the deadline and the options an invocation is made with.
type optionsLambda struct {
	left    time.Duration
	options lambda.Options
}

func (o *optionsLambda) Invoke(ctx context.Context, _ *lambda.InvokeInput, opts ...func(*lambda.Options)) (*lambda.InvokeOutput, error) {
	if deadline, ok := ctx.Deadline(); ok {
		o.left = time.Until(deadline)
	}
	o.options.RetryMaxAttempts = 3
	for _, opt := range opts {
		opt(&o.options)
	}
	return &lambda.InvokeOutput{StatusCode: 202}, nil
}

func TestAnInvocationIsTriedOnceWithinASecond(t *testing.T) {
	// The written change waits for it: the SDK's retries, each with its back-off, could hold the
	// answer for seconds, and a change that is not pushed is only a push the fewer.
	fn := &optionsLambda{}

	if err := New(fn, "push").Notify(context.Background(), alice, push.Change{TaskID: 7, Kind: push.Added}); err != nil {
		t.Fatal(err)
	}

	if fn.options.RetryMaxAttempts != 1 {
		t.Errorf("up to %d attempts; want one", fn.options.RetryMaxAttempts)
	}
	if fn.left <= 0 || fn.left > time.Second {
		t.Errorf("%v left; want at most a second", fn.left)
	}
}
