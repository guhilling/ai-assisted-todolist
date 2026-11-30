package store

import (
	"context"
	"errors"
	"fmt"
	"strconv"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/feature/dynamodb/attributevalue"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb/types"

	"github.com/guhilling/ai-assisted-todolist/serverless/internal/auth"
	"github.com/guhilling/ai-assisted-todolist/serverless/internal/identity"
)

// ItemAPI is the DynamoDB calls that read and write items: sessions', the task writes', and the
// transactions that keep a user's drafts and their count together.
type ItemAPI interface {
	QueryAPI
	PutItem(ctx context.Context, in *dynamodb.PutItemInput, opts ...func(*dynamodb.Options)) (*dynamodb.PutItemOutput, error)
	GetItem(ctx context.Context, in *dynamodb.GetItemInput, opts ...func(*dynamodb.Options)) (*dynamodb.GetItemOutput, error)
	UpdateItem(ctx context.Context, in *dynamodb.UpdateItemInput, opts ...func(*dynamodb.Options)) (*dynamodb.UpdateItemOutput, error)
	DeleteItem(ctx context.Context, in *dynamodb.DeleteItemInput, opts ...func(*dynamodb.Options)) (*dynamodb.DeleteItemOutput, error)
	TransactWriteItems(ctx context.Context, in *dynamodb.TransactWriteItemsInput, opts ...func(*dynamodb.Options)) (*dynamodb.TransactWriteItemsOutput, error)
}

// Sessions keeps the website's sessions and its sign-ins under way in the table (#549), and the
// apps' sessions (#281), each in a partition of its own, SESSION#<key> or SIGNIN#<key>, keyed by
// the hash of its cookie's value or of the app session token.
// expiresAt, in Unix seconds, is the table's TTL attribute, so an ended item deletes itself.
type Sessions struct {
	client ItemAPI
	table  string
	now    func() time.Time
}

// NewSessions returns sessions in the named table.
func NewSessions(client ItemAPI, table string) *Sessions {
	return &Sessions{client: client, table: table, now: time.Now}
}

var _ auth.Store = (*Sessions)(nil)

// sessionItem is a session as stored. Times are Unix seconds, like the TTL attribute.
type sessionItem struct {
	PK       string `dynamodbav:"PK"`
	SK       string `dynamodbav:"SK"`
	Email    string `dynamodbav:"email"`
	Name     string `dynamodbav:"name,omitempty"`
	Picture  string `dynamodbav:"picture,omitempty"`
	Provider string `dynamodbav:"provider"`
	Subject  string `dynamodbav:"subject,omitempty"`
	// Owner is the partition the session is linked from (Accounts.AccountEmail); empty in a
	// session begun before #622, which is linked from the partition of its email as sent.
	Owner string `dynamodbav:"owner,omitempty"`
	// App marks an app session (#281); absent in a website session.
	App       bool  `dynamodbav:"app,omitempty"`
	Created   int64 `dynamodbav:"created"`
	LastSeen  int64 `dynamodbav:"lastSeen"`
	ExpiresAt int64 `dynamodbav:"expiresAt"`
}

type pendingItem struct {
	PK       string `dynamodbav:"PK"`
	SK       string `dynamodbav:"SK"`
	Provider string `dynamodbav:"provider"`
	Verifier string `dynamodbav:"verifier"`
	Nonce    string `dynamodbav:"nonce"`
	// Deleting and Subject are a deletion's that the sign-in confirms (#635); absent otherwise.
	Deleting  string `dynamodbav:"deleting,omitempty"`
	Subject   string `dynamodbav:"subject,omitempty"`
	ExpiresAt int64  `dynamodbav:"expiresAt"`
}

// sessionKey is the key of the session item for this session key.
func sessionKey(key string) map[string]types.AttributeValue {
	return map[string]types.AttributeValue{
		"PK": &types.AttributeValueMemberS{Value: "SESSION#" + key},
		"SK": &types.AttributeValueMemberS{Value: "SESSION"},
	}
}

// pendingKey is the key of the item holding a sign-in under way.
func pendingKey(key string) map[string]types.AttributeValue {
	return map[string]types.AttributeValue{
		"PK": &types.AttributeValueMemberS{Value: "SIGNIN#" + key},
		"SK": &types.AttributeValueMemberS{Value: "SIGNIN"},
	}
}

// sessionLink is the item in the user's partition that names one of their sessions, so that
// deleting the account ends it (#553). It expires when the session can last no longer: seven days
// after a website session's start, 30 after an app session's (auth.Session.Lifetime).
type sessionLink struct {
	PK        string `dynamodbav:"PK"`
	SK        string `dynamodbav:"SK"`
	Created   int64  `dynamodbav:"created"`
	ExpiresAt int64  `dynamodbav:"expiresAt"`
}

// PutSession stores a new session, and first its link from the user's account: a link without a
// session ends nothing, a session without a link would outlive the account's deletion. The link
// is in the partition the account is keyed by (Accounts.AccountEmail), which the session item
// names for signing out; the session keeps the email as the provider sent it.
func (s *Sessions) PutSession(ctx context.Context, key string, session auth.Session, expires time.Time) error {
	email, err := accountEmail(ctx, s.client, s.table, session.Email)
	if err != nil {
		return fmt.Errorf("link the session: %w", err)
	}
	owner := OwnerKey(email)
	link, err := attributevalue.MarshalMap(sessionLink{PK: owner, SK: sessionLinkPrefix + key,
		Created: session.Created.Unix(), ExpiresAt: session.Created.Add(session.Lifetime()).Unix()})
	if err != nil {
		return err
	}
	if _, err := s.client.PutItem(ctx, &dynamodb.PutItemInput{TableName: aws.String(s.table), Item: link}); err != nil {
		return fmt.Errorf("link the session: %w", err)
	}
	item, err := attributevalue.MarshalMap(sessionItem{
		PK: "SESSION#" + key, SK: "SESSION",
		Email: session.Email, Name: session.Name, Picture: session.Picture,
		Provider: session.Provider, Subject: session.Subject, Owner: owner, App: session.App,
		Created: session.Created.Unix(), LastSeen: session.LastSeen.Unix(), ExpiresAt: expires.Unix(),
	})
	if err != nil {
		return err
	}
	_, err = s.client.PutItem(ctx, &dynamodb.PutItemInput{TableName: aws.String(s.table), Item: item})
	if err != nil {
		return fmt.Errorf("put session: %w", err)
	}
	return nil
}

// GetSession reads a session, or ok false when there is none. Whether it has ended is the
// caller's to judge from its times: TTL deletes late.
func (s *Sessions) GetSession(ctx context.Context, key string) (auth.Session, bool, error) {
	out, err := s.client.GetItem(ctx, &dynamodb.GetItemInput{TableName: aws.String(s.table), Key: sessionKey(key)})
	if err != nil {
		return auth.Session{}, false, fmt.Errorf("get session: %w", err)
	}
	if out.Item == nil {
		return auth.Session{}, false, nil
	}
	var it sessionItem
	if err := attributevalue.UnmarshalMap(out.Item, &it); err != nil {
		return auth.Session{}, false, fmt.Errorf("read session: %w", err)
	}
	return auth.Session{
		Identity: identity.Identity{Email: it.Email, Name: it.Name, Picture: it.Picture,
			Provider: it.Provider, Subject: it.Subject},
		Created: time.Unix(it.Created, 0), LastSeen: time.Unix(it.LastSeen, 0), App: it.App,
	}, true, nil
}

// TouchSession records a session's latest request and its new end, only while it still exists,
// so a request racing a sign-out cannot bring the session back.
func (s *Sessions) TouchSession(ctx context.Context, key string, lastSeen, expires time.Time) error {
	_, err := s.client.UpdateItem(ctx, &dynamodb.UpdateItemInput{
		TableName:           aws.String(s.table),
		Key:                 sessionKey(key),
		UpdateExpression:    aws.String("SET lastSeen = :seen, expiresAt = :expires"),
		ConditionExpression: aws.String("attribute_exists(PK)"),
		ExpressionAttributeValues: map[string]types.AttributeValue{
			":seen":    &types.AttributeValueMemberN{Value: strconv.FormatInt(lastSeen.Unix(), 10)},
			":expires": &types.AttributeValueMemberN{Value: strconv.FormatInt(expires.Unix(), 10)},
		},
	})
	var gone *types.ConditionalCheckFailedException
	if err != nil && !errors.As(err, &gone) {
		return fmt.Errorf("touch session: %w", err)
	}
	return nil
}

// signOutAttempts bounds how often a sign-out is tried again when a device is registered with the
// session while it ends.
const signOutAttempts = 8

// DeleteSession ends a session, and deletes its link from the user's account: from the partition
// the session names, or for one begun before #622, which names none, the partition of its email.
// An app session's device goes with it, unless another session has registered it since (Devices).
// The session item goes last, so that one that failed half-way is still there to name what is
// left, and trying again finishes it; each step is safe to repeat. A session is ended at most
// once its device is gone: one registered meanwhile is read again and deleted too.
func (s *Sessions) DeleteSession(ctx context.Context, key string) error {
	for attempt := 1; ; attempt++ {
		ended, err := s.deleteSession(ctx, key)
		if err != nil || ended {
			return err
		}
		if attempt == signOutAttempts {
			return errors.New("delete session: devices kept being registered with it")
		}
		if err := pause(ctx); err != nil {
			return err
		}
	}
}

// deleteSession is one try of DeleteSession, which says ended false when a device was registered
// with the session after it was read.
func (s *Sessions) deleteSession(ctx context.Context, key string) (bool, error) {
	out, err := s.client.GetItem(ctx, &dynamodb.GetItemInput{
		TableName: aws.String(s.table), Key: sessionKey(key), ConsistentRead: aws.Bool(true),
		ProjectionExpression:     aws.String("#owner, #email, #device"),
		ExpressionAttributeNames: map[string]string{"#owner": "owner", "#email": "email", "#device": "device"},
	})
	if err != nil {
		return false, fmt.Errorf("read session: %w", err)
	}
	if out.Item == nil {
		return true, nil
	}
	var owner string
	if named, ok := out.Item["owner"].(*types.AttributeValueMemberS); ok && named.Value != "" {
		owner = named.Value
	} else if email, ok := out.Item["email"].(*types.AttributeValueMemberS); ok {
		owner = OwnerKey(email.Value)
	}
	device, _ := out.Item["device"].(*types.AttributeValueMemberS)
	if owner != "" {
		// An app session's device (#277) ends with it.
		if device != nil && device.Value != "" {
			if err := forgetDevice(ctx, s.client, s.table, owner, device.Value, key); err != nil {
				return false, err
			}
		}
		_, err = s.client.DeleteItem(ctx, &dynamodb.DeleteItemInput{TableName: aws.String(s.table),
			Key: map[string]types.AttributeValue{
				"PK": &types.AttributeValueMemberS{Value: owner},
				"SK": &types.AttributeValueMemberS{Value: sessionLinkPrefix + key},
			}})
		if err != nil {
			return false, fmt.Errorf("unlink session: %w", err)
		}
	}
	// Only while it names the device it was read with: one registered meanwhile is deleted on the
	// next try.
	del := &dynamodb.DeleteItemInput{TableName: aws.String(s.table), Key: sessionKey(key),
		ConditionExpression:      aws.String("attribute_not_exists(#device)"),
		ExpressionAttributeNames: map[string]string{"#device": "device"}}
	if device != nil {
		del.ConditionExpression = aws.String("#device = :device")
		del.ExpressionAttributeValues = map[string]types.AttributeValue{":device": device}
	}
	_, err = s.client.DeleteItem(ctx, del)
	var changed *types.ConditionalCheckFailedException
	switch {
	case errors.As(err, &changed):
		return false, nil
	case err != nil:
		return false, fmt.Errorf("delete session: %w", err)
	}
	return true, nil
}

// PutPendingSignIn stores a sign-in under way.
func (s *Sessions) PutPendingSignIn(ctx context.Context, key string, p auth.PendingSignIn, expires time.Time) error {
	item, err := attributevalue.MarshalMap(pendingItem{
		PK: "SIGNIN#" + key, SK: "SIGNIN", Provider: p.Provider, Verifier: p.Verifier, Nonce: p.Nonce,
		Deleting: p.Deleting, Subject: p.Subject, ExpiresAt: expires.Unix(),
	})
	if err != nil {
		return err
	}
	_, err = s.client.PutItem(ctx, &dynamodb.PutItemInput{TableName: aws.String(s.table), Item: item})
	if err != nil {
		return fmt.Errorf("put sign-in: %w", err)
	}
	return nil
}

// ClaimIDToken records an ID token traded for an app session, by the hash of its claims, as
// TRADED#<key>, and says whether it was the first claim: a conditional put, so two trades at once
// cannot both pass. The record's TTL ends it once the ID token it names is no longer valid.
func (s *Sessions) ClaimIDToken(ctx context.Context, key string, until time.Time) (bool, error) {
	_, err := s.client.PutItem(ctx, &dynamodb.PutItemInput{
		TableName: aws.String(s.table),
		Item: map[string]types.AttributeValue{
			"PK":        &types.AttributeValueMemberS{Value: "TRADED#" + key},
			"SK":        &types.AttributeValueMemberS{Value: "TRADED"},
			"expiresAt": &types.AttributeValueMemberN{Value: strconv.FormatInt(until.Unix(), 10)},
		},
		ConditionExpression: aws.String("attribute_not_exists(PK)"),
	})
	var taken *types.ConditionalCheckFailedException
	switch {
	case err == nil:
		return true, nil
	case errors.As(err, &taken):
		return false, nil
	default:
		return false, fmt.Errorf("claim an ID token: %w", err)
	}
}

// TakePendingSignIn deletes a sign-in under way and returns what it was, in one request, so two
// callbacks with the same state cannot both finish it. One past its time counts as none.
func (s *Sessions) TakePendingSignIn(ctx context.Context, key string) (auth.PendingSignIn, bool, error) {
	out, err := s.client.DeleteItem(ctx, &dynamodb.DeleteItemInput{
		TableName: aws.String(s.table), Key: pendingKey(key), ReturnValues: types.ReturnValueAllOld,
	})
	if err != nil {
		return auth.PendingSignIn{}, false, fmt.Errorf("take sign-in: %w", err)
	}
	if out.Attributes == nil {
		return auth.PendingSignIn{}, false, nil
	}
	var it pendingItem
	if err := attributevalue.UnmarshalMap(out.Attributes, &it); err != nil {
		return auth.PendingSignIn{}, false, fmt.Errorf("read sign-in: %w", err)
	}
	if s.now().Unix() > it.ExpiresAt {
		return auth.PendingSignIn{}, false, nil
	}
	return auth.PendingSignIn{Provider: it.Provider, Verifier: it.Verifier, Nonce: it.Nonce,
		Deleting: it.Deleting, Subject: it.Subject}, true, nil
}
