// Package secrets reads from Secrets Manager the settings a deployment keeps out of OpenTofu and a
// Lambda function's configuration, such as Google's client secret (#554): those whose setting
// names a secret rather than holding the value. It is the one place Secrets Manager's types may
// appear.
package secrets

import (
	"context"

	"github.com/aws/aws-sdk-go-v2/service/secretsmanager"
)

// arnSuffix marks a setting that names a secret: X_SECRET_ARN holds the ARN whose value is
// X_SECRET.
const arnSuffix = "_SECRET_ARN"

// API is the one Secrets Manager call this package makes.
type API interface {
	GetSecretValue(ctx context.Context, in *secretsmanager.GetSecretValueInput,
		opts ...func(*secretsmanager.Options)) (*secretsmanager.GetSecretValueOutput, error)
}

// Resolve returns a getenv over environ, KEY=value pairs as os.Environ gives them, in which each
// setting X_SECRET_ARN also gives X_SECRET, read from that secret once, now: at a cold start, never
// during a request. A secret that cannot be read fails the start, and so does a setting given both
// ways, since one of them would be ignored without a word. It is Defer with every secret read.
func Resolve(ctx context.Context, environ []string, client API) (func(string) string, error) {
	getenv, deferred, err := Defer(environ, client)
	if err != nil {
		return nil, err
	}
	resolved := make(map[string]string, len(deferred))
	for name, secret := range deferred {
		value, err := secret.Value(ctx)
		if err != nil {
			return nil, err
		}
		resolved[name] = value
	}
	return func(k string) string {
		if v, ok := resolved[k]; ok {
			return v
		}
		return getenv(k)
	}, nil
}
