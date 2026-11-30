package store

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/feature/dynamodb/attributevalue"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb/types"

	"github.com/guhilling/ai-assisted-todolist/serverless/internal/device"
)

// devicePrefix starts the sort key of a device in its owner's partition, DEVICE#<installation id>.
const devicePrefix = "DEVICE#"

// deviceAttempts bounds how often a registration is tried again after losing a race with another
// write to its session or to the device it replaces.
const deviceAttempts = 8

// Devices keeps the devices the apps register for push notifications (#277), each a
// DEVICE#<installation id> item in its owner's partition, so that deleting the account deletes
// it. A device lasts as long as the app session that registered it: the device names its session,
// the session item names its device (`device`), and the device's expiresAt is the session's, so
// TTL takes both at the same end. Signing out deletes it with the session (Sessions.DeleteSession).
type Devices struct {
	client ItemAPI
	table  string
	now    func() time.Time
}

// NewDevices returns the devices in the named table.
func NewDevices(client ItemAPI, table string) *Devices {
	return &Devices{client: client, table: table, now: time.Now}
}

// deviceItem is a device as stored. Session is the key of the app session it belongs to, and
// ExpiresAt that session's end, in Unix seconds.
type deviceItem struct {
	PK        string `dynamodbav:"PK"`
	SK        string `dynamodbav:"SK"`
	Platform  string `dynamodbav:"platform"`
	Token     string `dynamodbav:"token"`
	Language  string `dynamodbav:"language"`
	Session   string `dynamodbav:"session"`
	ExpiresAt int64  `dynamodbav:"expiresAt"`
}

// deviceKey is the key of the device with this installation id in the partition owner.
func deviceKey(owner, installationID string) map[string]types.AttributeValue {
	return map[string]types.AttributeValue{
		"PK": &types.AttributeValueMemberS{Value: owner},
		"SK": &types.AttributeValueMemberS{Value: devicePrefix + installationID},
	}
}

// Register records d as the device of the app session keyed session, in one transaction: the
// device, written over any earlier one with its installation id, so that signing in again on the
// same phone moves it to the new session; the session naming it, on the condition that the
// session still lasts; and the session's earlier device deleted, when it named another one that
// is still its own. A session that has ended, never was, or is the website's is ErrNoSession.
func (d *Devices) Register(ctx context.Context, session string, dev device.Device) error {
	for attempt := 1; ; attempt++ {
		items, err := d.registration(ctx, session, dev)
		if err != nil {
			return err
		}
		_, err = d.client.TransactWriteItems(ctx, &dynamodb.TransactWriteItemsInput{TransactItems: items})
		if err == nil {
			return nil
		}
		// Lost a race: the session ended or named another device meanwhile, or the device it
		// replaces was registered again. Read again, which tells which.
		var cancelled *types.TransactionCanceledException
		if !errors.As(err, &cancelled) || !raced(cancelled) {
			return fmt.Errorf("register a device: %w", err)
		}
		if attempt == deviceAttempts {
			return fmt.Errorf("register a device: its session kept changing: %w", err)
		}
		if err := pause(ctx); err != nil {
			return err
		}
	}
}

// raced says whether a transaction was cancelled by a condition or by another write alone.
func raced(cancelled *types.TransactionCanceledException) bool {
	for _, reason := range cancelled.CancellationReasons {
		switch aws.ToString(reason.Code) {
		case "None", "ConditionalCheckFailed", "TransactionConflict":
		default:
			return false
		}
	}
	return true
}

// registeringSession is what a registration reads of the session item.
type registeringSession struct {
	Email     string `dynamodbav:"email"`
	Owner     string `dynamodbav:"owner"`
	App       bool   `dynamodbav:"app"`
	ExpiresAt int64  `dynamodbav:"expiresAt"`
	Device    string `dynamodbav:"device"`
}

// registration reads the session, and the device it names, and returns the transaction that
// registers dev with it, conditional on both being as read.
func (d *Devices) registration(ctx context.Context, session string, dev device.Device) ([]types.TransactWriteItem, error) {
	out, err := d.client.GetItem(ctx, &dynamodb.GetItemInput{
		TableName: aws.String(d.table), Key: sessionKey(session), ConsistentRead: aws.Bool(true),
		ProjectionExpression:     aws.String("#email, #owner, #app, #expires, #device"),
		ExpressionAttributeNames: map[string]string{"#email": "email", "#owner": "owner", "#app": "app", "#expires": "expiresAt", "#device": "device"},
	})
	if err != nil {
		return nil, fmt.Errorf("read the device's session: %w", err)
	}
	var s registeringSession
	if err := attributevalue.UnmarshalMap(out.Item, &s); err != nil {
		return nil, fmt.Errorf("read the device's session: %w", err)
	}
	now := d.now().Unix()
	if out.Item == nil || !s.App || s.ExpiresAt <= now {
		return nil, device.ErrNoSession
	}
	owner := s.Owner
	if owner == "" {
		owner = OwnerKey(s.Email)
	}
	item, err := attributevalue.MarshalMap(deviceItem{
		PK: owner, SK: devicePrefix + dev.InstallationID, Platform: string(dev.Platform), Token: dev.Token,
		Language: string(dev.Language), Session: session, ExpiresAt: s.ExpiresAt,
	})
	if err != nil {
		return nil, err
	}
	// The session must last, and still name the device it was read with, so that the one it
	// replaces is the one deleted below.
	names := map[string]string{"#expires": "expiresAt", "#device": "device"}
	values := map[string]types.AttributeValue{
		":id": &types.AttributeValueMemberS{Value: dev.InstallationID}, ":now": number(now),
	}
	condition := "attribute_exists(PK) AND #expires > :now AND "
	if s.Device == "" {
		condition += "attribute_not_exists(#device)"
	} else {
		condition += "#device = :previous"
		values[":previous"] = &types.AttributeValueMemberS{Value: s.Device}
	}
	items := []types.TransactWriteItem{
		{Put: &types.Put{TableName: aws.String(d.table), Item: item}},
		{Update: &types.Update{
			TableName: aws.String(d.table), Key: sessionKey(session),
			UpdateExpression: aws.String("SET #device = :id"), ConditionExpression: aws.String(condition),
			ExpressionAttributeNames: names, ExpressionAttributeValues: values,
		}},
	}
	if s.Device == "" || s.Device == dev.InstallationID {
		return items, nil
	}
	previous, err := d.client.GetItem(ctx, &dynamodb.GetItemInput{
		TableName: aws.String(d.table), Key: deviceKey(owner, s.Device), ConsistentRead: aws.Bool(true),
		ProjectionExpression: aws.String("#session"), ExpressionAttributeNames: map[string]string{"#session": "session"},
	})
	if err != nil {
		return nil, fmt.Errorf("read the session's earlier device: %w", err)
	}
	if named, ok := previous.Item["session"].(*types.AttributeValueMemberS); !ok || named.Value != session {
		// Gone, or another session's since it signed in on that phone again: not this one's to delete.
		return items, nil
	}
	return append(items, types.TransactWriteItem{Delete: &types.Delete{
		TableName: aws.String(d.table), Key: deviceKey(owner, s.Device),
		ConditionExpression:       aws.String("#session = :session"),
		ExpressionAttributeNames:  map[string]string{"#session": "session"},
		ExpressionAttributeValues: map[string]types.AttributeValue{":session": &types.AttributeValueMemberS{Value: session}},
	}}), nil
}

// forgetDevice deletes the device with installationID in the partition owner when the session
// keyed session has ended, unless another session has registered it since: signing in again on
// the same phone moves the device to the new session, which must keep it.
func forgetDevice(ctx context.Context, client ItemAPI, table, owner, installationID, session string) error {
	_, err := client.DeleteItem(ctx, &dynamodb.DeleteItemInput{
		TableName: aws.String(table), Key: deviceKey(owner, installationID),
		ConditionExpression:       aws.String("#session = :session"),
		ExpressionAttributeNames:  map[string]string{"#session": "session"},
		ExpressionAttributeValues: map[string]types.AttributeValue{":session": &types.AttributeValueMemberS{Value: session}},
	})
	var kept *types.ConditionalCheckFailedException
	if err != nil && !errors.As(err, &kept) {
		return fmt.Errorf("delete the session's device: %w", err)
	}
	return nil
}

// Registered is the devices in the partition owner whose session has not ended: what a push goes
// to (#277). owner is a partition key, OwnerKey of the caller's email for a request, or the PK of
// an item on the table's stream. Those past their expiresAt are left out, since TTL deletes late.
// An eventually consistent read: a device registered a moment ago may be missing, which costs one
// push at most.
func (d *Devices) Registered(ctx context.Context, owner string) ([]device.Device, error) {
	in := &dynamodb.QueryInput{
		TableName:                aws.String(d.table),
		KeyConditionExpression:   aws.String("PK = :pk AND begins_with(SK, :device)"),
		FilterExpression:         aws.String("#expires > :now"),
		ExpressionAttributeNames: map[string]string{"#expires": "expiresAt"},
		ExpressionAttributeValues: map[string]types.AttributeValue{
			":pk":     &types.AttributeValueMemberS{Value: owner},
			":device": &types.AttributeValueMemberS{Value: devicePrefix},
			":now":    number(d.now().Unix()),
		},
	}
	var devices []device.Device
	for {
		out, err := d.client.Query(ctx, in)
		if err != nil {
			return nil, fmt.Errorf("query devices: %w", err)
		}
		var items []deviceItem
		if err := attributevalue.UnmarshalListOfMaps(out.Items, &items); err != nil {
			return nil, fmt.Errorf("read devices: %w", err)
		}
		for _, it := range items {
			devices = append(devices, device.Device{
				InstallationID: strings.TrimPrefix(it.SK, devicePrefix), Platform: device.Platform(it.Platform),
				Token: it.Token, Language: device.Language(it.Language),
			})
		}
		if len(out.LastEvaluatedKey) == 0 {
			return devices, nil
		}
		in.ExclusiveStartKey = out.LastEvaluatedKey
	}
}
