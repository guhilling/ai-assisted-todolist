package secrets

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/aws/aws-sdk-go-v2/service/secretsmanager"
)

// failing answers GetSecretValue with an error the first fails times, then as stored does.
type failing struct {
	stored
	fails int
}

func (f *failing) GetSecretValue(ctx context.Context, in *secretsmanager.GetSecretValueInput,
	opts ...func(*secretsmanager.Options)) (*secretsmanager.GetSecretValueOutput, error) {
	if f.fails > 0 {
		f.fails--
		f.calls++
		return nil, errors.New("Secrets Manager did not answer")
	}
	return f.stored.GetSecretValue(ctx, in, opts...)
}

// heeding answers as stored does, but fails, as the SDK does, for a context that is done.
type heeding struct{ stored }

func (h *heeding) GetSecretValue(ctx context.Context, in *secretsmanager.GetSecretValueInput,
	opts ...func(*secretsmanager.Options)) (*secretsmanager.GetSecretValueOutput, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	return h.stored.GetSecretValue(ctx, in, opts...)
}

// textless answers with a secret stored as bytes.
type textless struct{}

func (textless) GetSecretValue(context.Context, *secretsmanager.GetSecretValueInput,
	...func(*secretsmanager.Options)) (*secretsmanager.GetSecretValueOutput, error) {
	return &secretsmanager.GetSecretValueOutput{SecretBinary: []byte("key")}, nil
}

// A cold start no longer waits for Secrets Manager (#801): a setting that names a secret is
// handed on as a Secret, read when first needed, and the start asks nothing.
func TestADeferredSecretIsNotReadAtTheStart(t *testing.T) {
	client := &stored{values: map[string]string{"arn:google": "g-secret"}}
	env := []string{"TASKFEST_OIDC_GOOGLE_CLIENT_SECRET_ARN=arn:google", "TABLE_NAME=t"}

	getenv, deferred, err := Defer(env, client)

	if err != nil {
		t.Fatal(err)
	}
	if client.calls != 0 {
		t.Errorf("%d calls at the start, want none", client.calls)
	}
	if got := getenv("TABLE_NAME"); got != "t" {
		t.Errorf("other settings pass through: %q", got)
	}
	if got := getenv("TASKFEST_OIDC_GOOGLE_CLIENT_SECRET"); got != "" {
		t.Errorf("the secret's value is in the settings: %q", got)
	}
	if deferred["TASKFEST_OIDC_GOOGLE_CLIENT_SECRET"] == nil {
		t.Errorf("no deferred secret for the setting: %v", deferred)
	}
}

// Read once, then kept: a sign-in after the first asks Secrets Manager nothing.
func TestADeferredSecretIsReadOnceThenKept(t *testing.T) {
	client := &stored{values: map[string]string{"arn:google": "g-secret"}}
	_, deferred, _ := Defer([]string{"X_SECRET_ARN=arn:google"}, client)

	for range 2 {
		got, err := deferred["X_SECRET"].Value(context.Background())
		if err != nil || got != "g-secret" {
			t.Fatalf("value %q, err %v", got, err)
		}
	}
	if client.calls != 1 {
		t.Errorf("%d calls, want 1", client.calls)
	}
}

// A failed read fails that one use and is not remembered: the next tries again.
func TestAFailedReadIsTriedAgainNextTime(t *testing.T) {
	client := &failing{stored: stored{values: map[string]string{"arn:google": "g-secret"}}, fails: 1}
	_, deferred, _ := Defer([]string{"X_SECRET_ARN=arn:google"}, client)

	if _, err := deferred["X_SECRET"].Value(context.Background()); err == nil {
		t.Fatal("the failed read gave no error")
	}
	got, err := deferred["X_SECRET"].Value(context.Background())
	if err != nil || got != "g-secret" {
		t.Errorf("second read: value %q, err %v", got, err)
	}
}

// A secret stored as bytes would pass for an empty setting; as at the start before, it is refused.
func TestADeferredSecretWithoutTextIsRefused(t *testing.T) {
	_, deferred, _ := Defer([]string{"X_SECRET_ARN=arn:bytes"}, textless{})

	if _, err := deferred["X_SECRET"].Value(context.Background()); err == nil {
		t.Error("no error")
	}
}

// A setting given both ways still fails the start: one of the two would be ignored without a word.
func TestADeferredSettingGivenBothWaysIsRefused(t *testing.T) {
	_, _, err := Defer([]string{"X_SECRET=plain", "X_SECRET_ARN=arn:x"}, &stored{})

	if err == nil {
		t.Error("no error")
	}
}

// An empty secret would be sent to the provider as one, and the sign-in fail there with a reason
// that hides this one: it is refused as a read that failed.
func TestAnEmptyDeferredSecretIsRefused(t *testing.T) {
	client := &stored{values: map[string]string{"arn:empty": "  "}}
	_, deferred, _ := Defer([]string{"X_SECRET_ARN=arn:empty"}, client)

	if _, err := deferred["X_SECRET"].Value(context.Background()); err == nil {
		t.Error("no error")
	}
}

// A caller that gives up does not fail the read: it goes on to its own end, bounded by
// readTimeout, and is kept for the next caller.
func TestACancelledCallerDoesNotFailTheRead(t *testing.T) {
	client := &heeding{stored{values: map[string]string{"arn:google": "g-secret"}}}
	_, deferred, _ := Defer([]string{"X_SECRET_ARN=arn:google"}, client)
	ctx, cancel := context.WithCancel(context.Background())
	cancel()

	got, err := deferred["X_SECRET"].Value(ctx)

	if err != nil || got != "g-secret" {
		t.Errorf("value %q, err %v", got, err)
	}
}

// A value its user found broken is forgotten, and read afresh the next time.
func TestAForgottenSecretIsReadAgain(t *testing.T) {
	client := &stored{values: map[string]string{"arn:key": "broken"}}
	_, deferred, _ := Defer([]string{"X_SECRET_ARN=arn:key"}, client)
	secret := deferred["X_SECRET"]
	_, _ = secret.Value(context.Background())

	secret.Forget()
	client.values["arn:key"] = "put right"
	got, err := secret.Value(context.Background())

	if err != nil || got != "put right" {
		t.Errorf("value %q, err %v", got, err)
	}
}

// The caller's deadline still bounds its wait, as the push function's start bounds its reads.
func TestACallersDeadlineStillHolds(t *testing.T) {
	client := &heeding{stored{values: map[string]string{"arn:google": "g-secret"}}}
	_, deferred, _ := Defer([]string{"X_SECRET_ARN=arn:google"}, client)
	ctx, cancel := context.WithDeadline(context.Background(), time.Now().Add(-time.Second))
	defer cancel()

	if _, err := deferred["X_SECRET"].Value(ctx); err == nil {
		t.Error("read after the caller's deadline")
	}
}
