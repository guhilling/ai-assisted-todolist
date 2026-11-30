// Package fcm sends a push to an Android phone through Firebase Cloud Messaging's HTTP v1 API
// (#277), as push.Sender, with a Google access token that needs no key of Google's: the push
// function trades its own AWS credentials for it through Workload Identity Federation, and
// impersonates the service account that may send. It takes the AWS credentials through
// x/oauth2's AwsSecurityCredentialsSupplier, which cmd/push implements, and imports no AWS package.
package fcm

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"time"

	"golang.org/x/oauth2"
	"golang.org/x/oauth2/google/externalaccount"

	"github.com/guhilling/ai-assisted-todolist/serverless/internal/push"
)

const (
	// endpoint is FCM's API.
	endpoint = "https://fcm.googleapis.com"
	// stsURL is Google's Security Token Service, which trades the AWS credentials for a token of
	// the workload identity pool.
	stsURL = "https://sts.googleapis.com/v1/token"
	// iamURL is IAM's credentials API, before the service account's email, which trades that
	// token for the service account's.
	iamURL = "https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/"
	// scope is what the service account's token is for: sending through FCM.
	scope = "https://www.googleapis.com/auth/firebase.messaging"
)

// Client sends pushes through one Firebase project.
type Client struct {
	base, project string
	http          *http.Client
}

// New returns the client for the Firebase project project, its Google project id, authorized by
// tokens. ctx is what the tokens are fetched with, for the client's whole life.
func New(ctx context.Context, project string, tokens oauth2.TokenSource) *Client {
	h := oauth2.NewClient(ctx, tokens)
	h.Timeout = 10 * time.Second
	return &Client{base: endpoint, project: project, http: h}
}

// TokenSource is the Google access tokens of serviceAccount, an email, for sending through FCM,
// traded for the AWS credentials aws supplies through the workload identity pool's provider
// audience, "//iam.googleapis.com/projects/<number>/locations/global/workloadIdentityPools/<pool>/providers/<provider>".
// A token is reused until shortly before it expires, an hour after it was traded, and each request
// of a trade is bounded by exchangeTimeout.
func TokenSource(ctx context.Context, audience, serviceAccount string, aws externalaccount.AwsSecurityCredentialsSupplier) (oauth2.TokenSource, error) {
	return tokenSource(ctx, audience, serviceAccount, aws, stsURL, iamURL)
}

// exchangeTimeout bounds each request of Google's token exchange, to STS and to IAM, the first
// and every refresh: a Google that does not answer must not hold the function until its own
// timeout.
const exchangeTimeout = 10 * time.Second

// tokenSource is TokenSource with Google's STS at sts and IAM's credentials API at iam, for tests.
func tokenSource(ctx context.Context, audience, serviceAccount string, aws externalaccount.AwsSecurityCredentialsSupplier, sts, iam string) (oauth2.TokenSource, error) {
	return tokenSourceWithin(ctx, audience, serviceAccount, aws, sts, iam, exchangeTimeout)
}

// tokenSourceWithin is tokenSource with each request of the exchange bounded by timeout. The
// bound is the HTTP client in the context the token source keeps for its whole life
// (oauth2.HTTPClient), so a refresh an hour later is bounded too.
func tokenSourceWithin(ctx context.Context, audience, serviceAccount string, aws externalaccount.AwsSecurityCredentialsSupplier, sts, iam string, timeout time.Duration) (oauth2.TokenSource, error) {
	ctx = context.WithValue(ctx, oauth2.HTTPClient, &http.Client{Timeout: timeout})
	return externalaccount.NewTokenSource(ctx, externalaccount.Config{
		Audience:                       audience,
		SubjectTokenType:               "urn:ietf:params:aws:token-type:aws4_request",
		TokenURL:                       sts,
		ServiceAccountImpersonationURL: iam + url.PathEscape(serviceAccount) + ":generateAccessToken",
		Scopes:                         []string{scope},
		AwsSecurityCredentialsSupplier: aws,
	})
}

// wireMessage is a push as FCM's HTTP v1 API takes it: a notification Android shows, which a later
// one with the same collapse key and tag replaces, and the task's id as data.
type wireMessage struct {
	Message struct {
		Token        string `json:"token"`
		Notification struct {
			Title string `json:"title"`
			Body  string `json:"body"`
		} `json:"notification"`
		Android struct {
			CollapseKey  string `json:"collapse_key"`
			Notification struct {
				Tag string `json:"tag"`
			} `json:"notification"`
		} `json:"android"`
		Data map[string]string `json:"data"`
	} `json:"message"`
}

// fcmError is what FCM answers a send it refuses with, as far as it tells whether the token is
// gone: FCM's own error code, and the fields a bad request names.
type fcmError struct {
	Error struct {
		Status  string `json:"status"`
		Details []struct {
			Type            string `json:"@type"`
			ErrorCode       string `json:"errorCode"`
			FieldViolations []struct {
				Field string `json:"field"`
			} `json:"fieldViolations"`
		} `json:"details"`
	} `json:"error"`
}

// Send sends m to the device with token. A token FCM no longer knows, UNREGISTERED, or one it
// refuses as no token at all, INVALID_ARGUMENT naming the message's token, is push.ErrGone. No
// error carries the token, since errors are logged.
func (c *Client) Send(ctx context.Context, token string, m push.Message) error {
	var msg wireMessage
	msg.Message.Token = token
	msg.Message.Notification.Title, msg.Message.Notification.Body = m.Title, m.Body
	msg.Message.Android.CollapseKey, msg.Message.Android.Notification.Tag = m.CollapseID, m.CollapseID
	msg.Message.Data = map[string]string{"taskId": m.TaskID}
	body, err := json.Marshal(msg)
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost,
		c.base+"/v1/projects/"+url.PathEscape(c.project)+"/messages:send", bytes.NewReader(body))
	if err != nil {
		return fmt.Errorf("FCM: %w", err)
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := c.http.Do(req)
	if err != nil {
		return fmt.Errorf("FCM: %w", err)
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode == http.StatusOK {
		return nil
	}
	var answer fcmError
	_ = json.NewDecoder(io.LimitReader(resp.Body, 16<<10)).Decode(&answer)
	code := ""
	gone := false
	for _, d := range answer.Error.Details {
		if d.ErrorCode != "" {
			code = d.ErrorCode
		}
		if d.ErrorCode == "UNREGISTERED" {
			gone = true
		}
		for _, v := range d.FieldViolations {
			if answer.Error.Status == "INVALID_ARGUMENT" && v.Field == "message.token" {
				gone = true
			}
		}
	}
	err = fmt.Errorf("FCM answered %d %s %s", resp.StatusCode, answer.Error.Status, code)
	if gone {
		return errors.Join(err, push.ErrGone)
	}
	return err
}
