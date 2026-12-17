// Command api is the TaskFest backend in Go (#547): every route of doc/api/openapi.json. On Lambda
// it serves API Gateway's HTTP API; anywhere else it is a plain HTTP server, for local development
// and the end-to-end tests, so both run the same code.
//
// Settings, from the environment: TABLE_NAME, the DynamoDB table; DYNAMODB_ENDPOINT, set only for
// DynamoDB Local; TASKFEST_ATTACHMENTS_BUCKET, the attachment bucket, as for the Quarkus backend;
// S3_ENDPOINT, set only for LocalStack; PORT, for the HTTP server, 8080 by default; sign-in's,
// which auth.LoadConfig lists, where a client secret X_SECRET may instead be X_SECRET_ARN, the
// Secrets Manager secret holding it (internal/secrets); TASKFEST_GRAVATAR_ENABLED, "false" to
// never ask Gravatar; TASKFEST_MINIMUM_APP_VERSION, the oldest app release served, as for the
// Quarkus backend; on Lambda, TASKFEST_ORIGIN_SECRET, the value CloudFront sends in
// lambdahttp.OriginHeader; TASKFEST_PUSH_FUNCTION, the push function each change to a task is
// handed to (#277, internal/notify), unset to push nothing, as locally and in the tests.
package main

import (
	"context"
	"io"
	"log/slog"
	"net/http"
	"os"
	"time"

	"github.com/aws/aws-lambda-go/lambda"
	"github.com/aws/aws-sdk-go-v2/config"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
	awslambda "github.com/aws/aws-sdk-go-v2/service/lambda"
	"github.com/aws/aws-sdk-go-v2/service/secretsmanager"

	// Lambda's provided.al2023 image has no zone database, and a task's due time is in a zone.
	_ "time/tzdata"

	"github.com/guhilling/ai-assisted-todolist/serverless/internal/api"
	"github.com/guhilling/ai-assisted-todolist/serverless/internal/auth"
	"github.com/guhilling/ai-assisted-todolist/serverless/internal/files"
	"github.com/guhilling/ai-assisted-todolist/serverless/internal/gravatar"
	"github.com/guhilling/ai-assisted-todolist/serverless/internal/lambdahttp"
	"github.com/guhilling/ai-assisted-todolist/serverless/internal/notify"
	"github.com/guhilling/ai-assisted-todolist/serverless/internal/secrets"
	"github.com/guhilling/ai-assisted-todolist/serverless/internal/store"
)

// The store says what a replace or a delete changed, which a push needs to tell done from changed
// and name a deleted task (#277); without it, both would push nothing.
var _ api.ChangeWrites = (*store.Writes)(nil)

// The store says whether a draft's add was retried, which pushes nothing (#277); without it, a
// retry would push as added again.
var _ api.DraftAdds = (*store.Writes)(nil)

// version is the release this build was made as, which GET /api/version reports. build.sh sets it
// from TASKFEST_VERSION, as a release's build will (#555); anything else is a build from main, as
// the Quarkus backend's 1.0.0-SNAPSHOT is.
var version = "1.0.0-SNAPSHOT"

// jsonLogger writes every log line to w as a JSON object, as the other functions' loggers do, so
// that logship hands its fields to the monitoring server: the sign-in's event, user and provider,
// which its usage statistics count by, and the level, which its warnings and errors are found by
// (#781). Go's default logger writes plain text, whose fields are only words in the message.
func jsonLogger(w io.Writer) *slog.Logger {
	return slog.New(slog.NewJSONHandler(w, nil))
}

func main() {
	slog.SetDefault(jsonLogger(os.Stdout))
	// What each step of the start takes (#801), logged at its end.
	var times startTimes
	began := time.Now()
	// Once per cold start, outside any request, so that warm requests reuse the client.
	cfg, err := config.LoadDefaultConfig(context.Background())
	times.config = time.Since(began)
	if err != nil {
		slog.Error("loading the AWS configuration failed", "error", err)
		os.Exit(1)
	}
	client := dynamodb.NewFromConfig(cfg, func(o *dynamodb.Options) {
		if endpoint := os.Getenv("DYNAMODB_ENDPOINT"); endpoint != "" {
			o.BaseEndpoint = &endpoint
		}
	})
	table := os.Getenv("TABLE_NAME")
	tasks := store.New(client, table)
	writes := store.NewWrites(client, table)
	bucketName := os.Getenv("TASKFEST_ATTACHMENTS_BUCKET")
	bucket := files.New(files.NewClient(cfg, os.Getenv("S3_ENDPOINT")), bucketName)
	// Opening the DynamoDB connection waits on the network, and so does reading the secrets: both
	// at once, so a cold start waits for the slower one only.
	primed := make(chan struct{})
	go func() {
		// Written here, read after <-primed: the channel's close orders the two.
		defer close(primed)
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		defer cancel()
		priming := time.Now()
		err := tasks.Prime(ctx)
		times.dynamodb, times.primed = time.Since(priming), err == nil
		if err != nil {
			// Only slower: the first request opens the connection instead.
			slog.Warn("priming the DynamoDB connection failed", "error", err)
		}
	}()
	// A client secret comes from Secrets Manager where the setting names one (#554), well inside
	// Lambda's ten seconds for a start, so a Secrets Manager that does not answer fails it with a
	// line that says so.
	secretsCtx, cancelSecrets := context.WithTimeout(context.Background(), 3*time.Second)
	reading := time.Now()
	settings, err := secrets.Resolve(secretsCtx, os.Environ(), secretsmanager.NewFromConfig(cfg))
	secretsTook := time.Since(reading)
	cancelSecrets()
	if err != nil {
		// A start that fails logs no initialised line, so this one says how long the read took.
		slog.Error("reading the secrets failed", "error", err, "initSecretsMs", milliseconds(secretsTook))
		os.Exit(1)
	}
	authConfig, err := auth.LoadConfig(settings)
	if err != nil {
		slog.Error("the sign-in configuration is wrong", "error", err)
		os.Exit(1)
	}
	minimumApp, err := api.MinimumAppVersionIn(os.Getenv)
	if err != nil {
		slog.Error("the minimum app version is wrong", "error", err)
		os.Exit(1)
	}
	avatars := gravatar.New(os.Getenv("TASKFEST_GRAVATAR_ENABLED") != "false", gravatar.DefaultBase)
	signIn := auth.New(authConfig, store.NewSessions(client, table), avatars)
	accounts := store.NewAccounts(client, table)
	server := &api.Server{Tasks: tasks, Writes: writes, Attachments: writes, Files: bucket, SignIn: signIn, Apps: signIn,
		Accounts: accounts, Emails: accounts, Version: version, MinimumAppVersion: minimumApp,
		// An app's device is registered with its app session (#277).
		Devices: store.NewDevices(client, table), AppSessionKeys: signIn,
		// The caller is the email their account is keyed by (#622), then settled under it.
		Caller: api.Settled(api.Keyed(func(r *http.Request) (string, bool) {
			id, ok := signIn.Identify(r)
			return id.Email, ok
		}, accounts), accounts)}
	if function := os.Getenv("TASKFEST_PUSH_FUNCTION"); function != "" {
		server.Notifier = notify.New(awslambda.NewFromConfig(cfg), function)
	}
	if bucketName != "" {
		// Without a bucket, as in a local stack with none, an account is deleted without a record.
		server.Records = bucket
	}
	// The website's deletion of an account signed in with Apple ends at the callback (#635).
	signIn.DeleteAccountsWith(server)
	routes := api.Routes(server)

	onLambda := os.Getenv("AWS_LAMBDA_RUNTIME_API") != ""
	originSecret := os.Getenv("TASKFEST_ORIGIN_SECRET")
	if onLambda && originSecret == "" {
		// FromOrigin would refuse every request; better a start that fails and says why.
		slog.Error("TASKFEST_ORIGIN_SECRET is not set")
		os.Exit(1)
	}

	<-primed
	// Only a start that goes on to serve says what its steps took.
	times.secrets, times.total = secretsTook, time.Since(began)
	logStart(slog.Default(), times)

	if onLambda {
		lambda.Start(lambdahttp.Handler(lambdahttp.FromOrigin(originSecret, routes)))
		return
	}
	port := os.Getenv("PORT")
	if port == "" {
		port = "8080"
	}
	slog.Info("serving HTTP", "port", port)
	srv := &http.Server{Addr: ":" + port, Handler: routes, ReadHeaderTimeout: 10 * time.Second}
	if err := srv.ListenAndServe(); err != nil {
		slog.Error("the HTTP server stopped", "error", err)
		os.Exit(1)
	}
}
