package secrets

import (
	"context"
	"fmt"
	"log/slog"
	"strings"
	"sync"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/secretsmanager"
)

// readTimeout bounds one read of a deferred secret, as the start bounded its reads before (#801):
// a Secrets Manager that does not answer fails the one sign-in that waits for it, not the request
// API Gateway gives up on after 29 seconds.
const readTimeout = 3 * time.Second

// A Secret is a setting kept in Secrets Manager that is read when first needed rather than at the
// start (#801), so that a cold start does not wait for it: a client secret, which only a sign-in
// uses. Once read it is kept for the function's life; a read that fails is tried again on the next
// use. It is safe for concurrent use.
type Secret struct {
	setting, arn string
	client       API
	mu           sync.Mutex
	value        *string
}

// Defer is Resolve without the reads: getenv over environ, as Resolve gives it but without the
// settings whose X_SECRET_ARN names a secret, and those secrets as Secrets by X_SECRET. A setting
// given both ways fails the start, as with Resolve.
func Defer(environ []string, client API) (func(string) string, map[string]*Secret, error) {
	settings := make(map[string]string, len(environ))
	for _, kv := range environ {
		if k, v, ok := strings.Cut(kv, "="); ok {
			settings[k] = v
		}
	}
	deferred := make(map[string]*Secret)
	for k, arn := range settings {
		name, ok := strings.CutSuffix(k, arnSuffix)
		if !ok {
			continue
		}
		name += "_SECRET"
		if _, both := settings[name]; both {
			return nil, nil, fmt.Errorf("%s and %s are both set", name, k)
		}
		deferred[name] = &Secret{setting: k, arn: arn, client: client}
	}
	return func(k string) string { return settings[k] }, deferred, nil
}

// Setting is the setting that names the secret, X_SECRET_ARN.
func (s *Secret) Setting() string {
	return s.setting
}

// Value is the secret's text, read from Secrets Manager the first time and kept after. A read that
// fails is logged, since it is the first sign of a broken secret now that the start no longer
// reads it, and returned.
func (s *Secret) Value(ctx context.Context) (string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.value != nil {
		return *s.value, nil
	}
	// Not the caller's cancellation: a browser that gives up would fail the read for whoever waits
	// next, and log a healthy secret as broken. Its deadline still holds, the nearer of the two.
	deadline := time.Now().Add(readTimeout)
	if theirs, ok := ctx.Deadline(); ok && theirs.Before(deadline) {
		deadline = theirs
	}
	ctx, cancel := context.WithDeadline(context.WithoutCancel(ctx), deadline)
	defer cancel()
	began := time.Now()
	value, err := s.read(ctx)
	took := float64(time.Since(began).Microseconds()) / 1000
	if err != nil {
		slog.Error("reading a secret failed", "setting", s.setting, "error", err, "readMs", took)
		return "", err
	}
	slog.Info("secret read", "setting", s.setting, "readMs", took)
	s.value = &value
	return value, nil
}

// Forget drops the value read, for a user that found it broken, such as a key that cannot sign:
// the next Value reads it afresh, so that a secret put right needs no new start.
func (s *Secret) Forget() {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.value = nil
}

// read asks Secrets Manager for the secret's text.
func (s *Secret) read(ctx context.Context) (string, error) {
	in := &secretsmanager.GetSecretValueInput{SecretId: aws.String(s.arn)}
	out, err := s.client.GetSecretValue(ctx, in)
	if err != nil {
		return "", fmt.Errorf("read %s: %w", s.setting, err)
	}
	if out.SecretString == nil {
		// Stored as bytes: an empty value would pass for one, and the sign-in fail less clearly.
		return "", fmt.Errorf("%s names a secret without text", s.setting)
	}
	if strings.TrimSpace(*out.SecretString) == "" {
		// A provider with an empty secret was not offered when the start read it; now that it is
		// offered before the read, its sign-in fails here, saying why, not at the provider.
		return "", fmt.Errorf("%s names an empty secret", s.setting)
	}
	return *out.SecretString, nil
}
