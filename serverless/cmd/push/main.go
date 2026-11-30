// Command push sends a change to a task to its owner's other devices (#277): the API invokes it
// asynchronously with a push.Event for each task added, changed, done, reopened or deleted, and it
// sends a visible notification to every device of the owner whose session lasts, but for the one
// of the session that made the change, through APNs to an iPhone and FCM to an Android phone. A
// device whose token its push service no longer knows is forgotten. It reads the task first, and
// sends the change as it holds then, or not at all when it no longer does, since events may arrive
// out of order. internal/push decides what is sent and when the event fails, for Lambda's retry:
// only when a retry sends nothing twice.
//
// Settings, from the environment: TABLE_NAME, the DynamoDB table; DYNAMODB_ENDPOINT, set only for
// DynamoDB Local. For APNs, all four or none: TASKFEST_APNS_KEY_SECRET_ARN, the Secrets Manager
// secret holding the .p8 key (internal/secrets resolves it into TASKFEST_APNS_KEY_SECRET), its
// TASKFEST_APNS_KEY_ID, the team's TASKFEST_APNS_TEAM_ID, and TASKFEST_APNS_TOPIC, the
// environment's bundle id. For FCM, all three or none: TASKFEST_FCM_PROJECT_ID, the Firebase
// project, TASKFEST_GOOGLE_WIF_AUDIENCE, the workload identity pool's provider that trusts the
// function's AWS role, and TASKFEST_GOOGLE_SERVICE_ACCOUNT, the email of the service account that
// may send. A platform without its settings is skipped, and that is logged; one with only some of
// them fails the start.
package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"time"

	"github.com/aws/aws-lambda-go/lambda"
	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/config"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
	"github.com/aws/aws-sdk-go-v2/service/secretsmanager"
	"golang.org/x/oauth2/google/externalaccount"

	"github.com/guhilling/ai-assisted-todolist/serverless/internal/device"
	"github.com/guhilling/ai-assisted-todolist/serverless/internal/push"
	"github.com/guhilling/ai-assisted-todolist/serverless/internal/push/apns"
	"github.com/guhilling/ai-assisted-todolist/serverless/internal/push/fcm"
	"github.com/guhilling/ai-assisted-todolist/serverless/internal/secrets"
	"github.com/guhilling/ai-assisted-todolist/serverless/internal/store"
)

func main() {
	slog.SetDefault(slog.New(slog.NewJSONHandler(os.Stdout, nil)))
	ctx := context.Background()
	cfg, err := config.LoadDefaultConfig(ctx)
	if err != nil {
		slog.Error("loading the AWS configuration failed", "error", err)
		os.Exit(1)
	}
	client := dynamodb.NewFromConfig(cfg, func(o *dynamodb.Options) {
		if endpoint := os.Getenv("DYNAMODB_ENDPOINT"); endpoint != "" {
			o.BaseEndpoint = &endpoint
		}
	})
	secretsCtx, cancel := context.WithTimeout(ctx, 3*time.Second)
	settings, err := secrets.Resolve(secretsCtx, os.Environ(), secretsmanager.NewFromConfig(cfg))
	cancel()
	if err != nil {
		slog.Error("reading the secrets failed", "error", err)
		os.Exit(1)
	}
	sendTo, err := senders(ctx, settings, awsSupplier{creds: cfg.Credentials, region: cfg.Region})
	if err != nil {
		slog.Error("the push settings are wrong", "error", err)
		os.Exit(1)
	}
	table := os.Getenv("TABLE_NAME")
	devices := store.NewDevices(client, table)
	pusher := &push.Pusher{Devices: devices, Installations: devices, Tasks: store.NewCurrent(client, table),
		Senders: sendTo}
	lambda.Start(func(ctx context.Context, e push.Event) error {
		return handle(ctx, pusher, e)
	})
}

// pusher is push.Pusher as the handler uses it.
type pusher interface {
	Push(ctx context.Context, e push.Event) error
}

// handle pushes e, unless it names no owner, task or known kind: a bug in the API, which a retry
// would not mend, so it is logged and dropped.
func handle(ctx context.Context, p pusher, e push.Event) error {
	if e.Owner == "" || e.TaskID == 0 || !e.Kind.Known() {
		slog.ErrorContext(ctx, "a push event is dropped: it names no owner, task or known kind",
			"task", e.TaskID, "kind", e.Kind)
		return nil
	}
	return p.Push(ctx, e)
}

// senders is the push service for each platform whose settings are given: APNs for iOS, FCM for
// Android, its Google tokens traded for the AWS credentials aws supplies. A platform whose
// settings are all missing is left out; one with only some of them is an error.
func senders(ctx context.Context, settings func(string) string, aws externalaccount.AwsSecurityCredentialsSupplier) (map[device.Platform]push.Sender, error) {
	out := map[device.Platform]push.Sender{}
	apnsSettings, err := complete(settings, "TASKFEST_APNS_KEY_SECRET", "TASKFEST_APNS_KEY_ID",
		"TASKFEST_APNS_TEAM_ID", "TASKFEST_APNS_TOPIC")
	switch {
	case err != nil:
		return nil, err
	case apnsSettings == nil:
		slog.WarnContext(ctx, "APNs is not configured: iPhones get no push")
	default:
		c, err := apns.New([]byte(apnsSettings[0]), apnsSettings[1], apnsSettings[2], apnsSettings[3])
		if err != nil {
			return nil, err
		}
		out[device.IOS] = c
	}
	fcmSettings, err := complete(settings, "TASKFEST_FCM_PROJECT_ID", "TASKFEST_GOOGLE_WIF_AUDIENCE",
		"TASKFEST_GOOGLE_SERVICE_ACCOUNT")
	switch {
	case err != nil:
		return nil, err
	case fcmSettings == nil:
		slog.WarnContext(ctx, "FCM is not configured: Android phones get no push")
	default:
		tokens, err := fcm.TokenSource(ctx, fcmSettings[1], fcmSettings[2], aws)
		if err != nil {
			return nil, err
		}
		out[device.Android] = fcm.New(ctx, fcmSettings[0], tokens)
	}
	return out, nil
}

// complete is the values of the settings names, in their order: nil when none is set, and an error
// naming the missing ones when only some are.
func complete(settings func(string) string, names ...string) ([]string, error) {
	var values, missing []string
	for _, name := range names {
		v := settings(name)
		if v == "" {
			missing = append(missing, name)
		}
		values = append(values, v)
	}
	switch len(missing) {
	case 0:
		return values, nil
	case len(names):
		return nil, nil
	}
	return nil, fmt.Errorf("%v set, but not %v", names, missing)
}

// awsSupplier hands Google's Workload Identity Federation the function's own AWS credentials, those
// of its role, and its region, which Google's STS signs a GetCallerIdentity request with to learn
// who is asking. The SDK's credentials cache renews them before they expire.
type awsSupplier struct {
	creds  aws.CredentialsProvider
	region string
}

// AwsRegion is the function's region.
func (s awsSupplier) AwsRegion(context.Context, externalaccount.SupplierOptions) (string, error) {
	if s.region == "" {
		return "", errors.New("no AWS region")
	}
	return s.region, nil
}

// AwsSecurityCredentials is the function's AWS credentials now.
func (s awsSupplier) AwsSecurityCredentials(ctx context.Context, _ externalaccount.SupplierOptions) (*externalaccount.AwsSecurityCredentials, error) {
	c, err := s.creds.Retrieve(ctx)
	if err != nil {
		return nil, fmt.Errorf("the function's AWS credentials: %w", err)
	}
	return &externalaccount.AwsSecurityCredentials{AccessKeyID: c.AccessKeyID, SecretAccessKey: c.SecretAccessKey,
		SessionToken: c.SessionToken}, nil
}
