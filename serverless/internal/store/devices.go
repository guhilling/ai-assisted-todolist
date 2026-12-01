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

// installationPrefix starts the partition of an installation's index, INSTALLATION#<id>, whose
// one item, INSTALLATION, names the account and the session that have the installation now.
const installationPrefix = "INSTALLATION#"

// deviceAttempts bounds how often a registration is tried again after losing a race with another
// write to its session or to the device it replaces.
const deviceAttempts = 8

// Devices keeps the devices the apps register for push notifications (#277), each a
// DEVICE#<installation id> item in its owner's partition, so that deleting the account deletes
// it. A device lasts as long as the app session that registered it: the device names its session,
// the session item names its device (`device`), and the device's expiresAt is the session's, so
// TTL takes both at the same end. Signing out deletes it with the session (Sessions.DeleteSession).
//
// An installation is one device, of one account at a time: its index item, INSTALLATION#<id>,
// names the partition and the session that have it, and registering it elsewhere takes it from
// them. Without the index, a phone that signed out of one account without reaching the backend
// and then into another would be the device of both, and get the first account's pushes.
type Devices struct {
	client DevicesAPI
	table  string
	now    func() time.Time
}

// DevicesAPI is the DynamoDB calls devices need: the item calls, and the batch read that tells
// which of their sessions still exist.
type DevicesAPI interface {
	ItemAPI
	BatchGetItem(ctx context.Context, in *dynamodb.BatchGetItemInput, opts ...func(*dynamodb.Options)) (*dynamodb.BatchGetItemOutput, error)
}

// NewDevices returns the devices in the named table.
func NewDevices(client DevicesAPI, table string) *Devices {
	return &Devices{client: client, table: table, now: time.Now}
}

// deviceItem is a device as stored. Session is the key of the app session it belongs to, Created
// when that session began, under the name a session link keeps it (linkCreated), so that deleting
// the account keeps the device of a session signed in since as it keeps the session; and ExpiresAt
// is the session's end. Times are Unix seconds.
type deviceItem struct {
	PK        string `dynamodbav:"PK"`
	SK        string `dynamodbav:"SK"`
	Platform  string `dynamodbav:"platform"`
	Token     string `dynamodbav:"token"`
	Language  string `dynamodbav:"language"`
	Session   string `dynamodbav:"session"`
	Created   int64  `dynamodbav:"created"`
	ExpiresAt int64  `dynamodbav:"expiresAt"`
}

// installationItem is an installation's index as stored: the partition and the session that have
// it, and that session's end, in Unix seconds, so TTL takes it with them.
type installationItem struct {
	PK        string `dynamodbav:"PK"`
	SK        string `dynamodbav:"SK"`
	Owner     string `dynamodbav:"owner"`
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
// device, written over any earlier one with its installation id in the account, so that signing
// in again on the same phone moves it to the new session; the session naming it, on the
// condition that the session still lasts; the installation's index naming the two, on the
// condition that it is as read, and the device it named in another account deleted; and the
// session's earlier device deleted with its index, when it named another one that is still its
// own. A session that has ended, never was, or is the website's is device.ErrNoSession.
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
		if !errors.As(err, &cancelled) || !lostRace(cancelled) {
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

// registeringSession is what a registration reads of the session item.
type registeringSession struct {
	Email     string `dynamodbav:"email"`
	Owner     string `dynamodbav:"owner"`
	App       bool   `dynamodbav:"app"`
	Created   int64  `dynamodbav:"created"`
	ExpiresAt int64  `dynamodbav:"expiresAt"`
	Device    string `dynamodbav:"device"`
}

// registration reads the session, and the indexes of the installation and of the device the
// session names, and returns the transaction that registers dev with it, conditional on all three
// being as read.
func (d *Devices) registration(ctx context.Context, session string, dev device.Device) ([]types.TransactWriteItem, error) {
	out, err := d.client.GetItem(ctx, &dynamodb.GetItemInput{
		TableName: aws.String(d.table), Key: sessionKey(session), ConsistentRead: aws.Bool(true),
		ProjectionExpression: aws.String("#email, #owner, #app, #created, #expires, #device"),
		ExpressionAttributeNames: map[string]string{"#email": "email", "#owner": "owner", "#app": "app",
			"#created": linkCreated, "#expires": "expiresAt", "#device": "device"},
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
		Language: string(dev.Language), Session: session, Created: s.Created, ExpiresAt: s.ExpiresAt,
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
	taken, err := d.takeInstallation(ctx, owner, session, s.ExpiresAt, dev.InstallationID)
	if err != nil {
		return nil, err
	}
	items = append(items, taken...)
	if s.Device == "" || s.Device == dev.InstallationID {
		return items, nil
	}
	earlier, ok, err := d.installation(ctx, s.Device)
	if err != nil {
		return nil, err
	}
	if !ok || earlier.Owner != owner || earlier.Session != session {
		// Gone, or another session's since it signed in on that phone again: not this one's to
		// delete, as long as that still holds when the registration is written.
		return append(items, types.TransactWriteItem{
			ConditionCheck: installationAsRead(d.table, s.Device, earlier, ok)}), nil
	}
	return append(items,
		types.TransactWriteItem{Delete: deleteIfSession(d.table, deviceKey(owner, s.Device), session)},
		types.TransactWriteItem{Delete: deleteIfSession(d.table, installationKey(s.Device), session)}), nil
}

// takeInstallation is the writes that give the installation id to the session keyed session in
// the partition owner: its index, conditional on being as read now, and the device that another
// account had under it deleted, while it is still that account's session's. A device of another
// session in the same account is the very item the registration writes over.
func (d *Devices) takeInstallation(ctx context.Context, owner, session string, expiresAt int64, installationID string) ([]types.TransactWriteItem, error) {
	had, ok, err := d.installation(ctx, installationID)
	if err != nil {
		return nil, err
	}
	index, err := attributevalue.MarshalMap(installationItem{
		PK: installationPrefix + installationID, SK: "INSTALLATION", Owner: owner, Session: session,
		ExpiresAt: expiresAt,
	})
	if err != nil {
		return nil, err
	}
	asRead := installationAsRead(d.table, installationID, had, ok)
	items := []types.TransactWriteItem{{Put: &types.Put{TableName: aws.String(d.table), Item: index,
		ConditionExpression: asRead.ConditionExpression, ExpressionAttributeNames: asRead.ExpressionAttributeNames,
		ExpressionAttributeValues: asRead.ExpressionAttributeValues}}}
	if ok && had.Owner != owner {
		items = append(items, types.TransactWriteItem{
			Delete: deleteIfSession(d.table, deviceKey(had.Owner, installationID), had.Session)})
	}
	return items, nil
}

// installationAsRead is the check that an installation's index is still as read: still naming
// the partition and session it named, or still not there when it was not (ok false). A
// registration that rests on it is cancelled when it changed, and reads again.
func installationAsRead(table, installationID string, read installationItem, ok bool) *types.ConditionCheck {
	check := &types.ConditionCheck{TableName: aws.String(table), Key: installationKey(installationID),
		ConditionExpression: aws.String("attribute_not_exists(PK)")}
	if ok {
		check.ConditionExpression = aws.String("#owner = :owner AND #session = :session")
		check.ExpressionAttributeNames = map[string]string{"#owner": "owner", "#session": "session"}
		check.ExpressionAttributeValues = map[string]types.AttributeValue{
			":owner":   &types.AttributeValueMemberS{Value: read.Owner},
			":session": &types.AttributeValueMemberS{Value: read.Session},
		}
	}
	return check
}

// installation reads an installation's index, strongly consistent, or ok false when there is none.
func (d *Devices) installation(ctx context.Context, installationID string) (installationItem, bool, error) {
	out, err := d.client.GetItem(ctx, &dynamodb.GetItemInput{
		TableName: aws.String(d.table), Key: installationKey(installationID), ConsistentRead: aws.Bool(true),
	})
	if err != nil {
		return installationItem{}, false, fmt.Errorf("read an installation: %w", err)
	}
	if out.Item == nil {
		return installationItem{}, false, nil
	}
	var it installationItem
	if err := attributevalue.UnmarshalMap(out.Item, &it); err != nil {
		return installationItem{}, false, fmt.Errorf("read an installation: %w", err)
	}
	return it, true, nil
}

// deleteIfSession deletes the item at key, a device or an installation's index, on the condition
// that it is gone already or still belongs to the session keyed session: one that another session
// has registered since must stay. In a transaction, and on its own (forgetDevice).
func deleteIfSession(table string, key map[string]types.AttributeValue, session string) *types.Delete {
	return &types.Delete{
		TableName: aws.String(table), Key: key,
		ConditionExpression:       aws.String("attribute_not_exists(PK) OR #session = :session"),
		ExpressionAttributeNames:  map[string]string{"#session": "session"},
		ExpressionAttributeValues: map[string]types.AttributeValue{":session": &types.AttributeValueMemberS{Value: session}},
	}
}

// forgetDevice deletes the device with installationID in the partition owner, and the
// installation's index, when the session keyed session ends, each unless another session has
// registered the installation since: signing in again on the same phone moves the device to the
// new session, which must keep it. Each delete is safe to repeat, so a sign-out that failed
// half-way is finished by trying it again.
func forgetDevice(ctx context.Context, client ItemAPI, table, owner, installationID, session string) error {
	for _, key := range []map[string]types.AttributeValue{deviceKey(owner, installationID), installationKey(installationID)} {
		if err := deleteForSession(ctx, client, table, key, session); err != nil {
			return err
		}
	}
	return nil
}

// deleteForSession deletes the item at key, a device or an installation's index, on its own,
// unless another session has registered the installation since (deleteIfSession), which keeps it
// without an error. Safe to repeat.
func deleteForSession(ctx context.Context, client ItemAPI, table string, key map[string]types.AttributeValue, session string) error {
	del := deleteIfSession(table, key, session)
	_, err := client.DeleteItem(ctx, &dynamodb.DeleteItemInput{
		TableName: del.TableName, Key: del.Key, ConditionExpression: del.ConditionExpression,
		ExpressionAttributeNames: del.ExpressionAttributeNames, ExpressionAttributeValues: del.ExpressionAttributeValues,
	})
	var kept *types.ConditionalCheckFailedException
	if err != nil && !errors.As(err, &kept) {
		return fmt.Errorf("delete the session's device: %w", err)
	}
	return nil
}

// Registered is Registrations without the sessions: the devices alone, which the store's tests of
// registering and signing out look at.
func (d *Devices) Registered(ctx context.Context, owner string) ([]device.Device, error) {
	registrations, err := d.Registrations(ctx, owner)
	if err != nil {
		return nil, err
	}
	var devices []device.Device
	for _, r := range registrations {
		devices = append(devices, r.Device)
	}
	return devices, nil
}

// Registrations is the devices in the partition owner whose session has not ended, each with the
// key of its session: what a push goes to (#277), which leaves out the device of the session that
// made the change. owner is a partition key, OwnerKey of the caller's email for a request, or the
// one a push event names. Those past their expiresAt are left out, since TTL deletes late, and so
// are those whose session item is gone: a device counts only while its session does, so one that
// a sign-out failed to delete gets no push. Both reads are strongly consistent, so a device
// registered or signed out a moment ago counts as it is.
func (d *Devices) Registrations(ctx context.Context, owner string) ([]device.Registration, error) {
	now := d.now().Unix()
	in := &dynamodb.QueryInput{
		TableName:                aws.String(d.table),
		ConsistentRead:           aws.Bool(true),
		KeyConditionExpression:   aws.String("PK = :pk AND begins_with(SK, :device)"),
		FilterExpression:         aws.String("#expires > :now"),
		ExpressionAttributeNames: map[string]string{"#expires": "expiresAt"},
		ExpressionAttributeValues: map[string]types.AttributeValue{
			":pk":     &types.AttributeValueMemberS{Value: owner},
			":device": &types.AttributeValueMemberS{Value: devicePrefix},
			":now":    number(now),
		},
	}
	var found []deviceItem
	for {
		out, err := d.client.Query(ctx, in)
		if err != nil {
			return nil, fmt.Errorf("query devices: %w", err)
		}
		var items []deviceItem
		if err := attributevalue.UnmarshalListOfMaps(out.Items, &items); err != nil {
			return nil, fmt.Errorf("read devices: %w", err)
		}
		found = append(found, items...)
		if len(out.LastEvaluatedKey) == 0 {
			break
		}
		in.ExclusiveStartKey = out.LastEvaluatedKey
	}
	sessions := make([]string, 0, len(found))
	for _, it := range found {
		sessions = append(sessions, it.Session)
	}
	live, err := d.liveSessions(ctx, sessions, now)
	if err != nil {
		return nil, err
	}
	var registrations []device.Registration
	for _, it := range found {
		if !live[it.Session] {
			continue
		}
		registrations = append(registrations, device.Registration{Device: device.Device{
			InstallationID: strings.TrimPrefix(it.SK, devicePrefix), Platform: device.Platform(it.Platform),
			Token: it.Token, Language: device.Language(it.Language),
		}, Session: it.Session})
	}
	return registrations, nil
}

// StillRegistered says whether the installation of r still belongs to the partition owner and to
// r's session: its index, read strongly consistent, names both. The push function asks it just
// before each send (#277), so that a device signed out, or signed in to another account, since
// Registrations read it gets nothing; that narrows the window to the send itself, and cannot
// close it.
func (d *Devices) StillRegistered(ctx context.Context, owner string, r device.Registration) (bool, error) {
	index, ok, err := d.installation(ctx, r.InstallationID)
	if err != nil {
		return false, err
	}
	return ok && index.Owner == owner && index.Session == r.Session, nil
}

// Forget deletes the device r in the partition owner, with its installation's index, once its push
// service has said that it no longer knows r's token (#277). Both go in one transaction, and only
// as r was read: the device while it still has r's token and session, so one that registered a new
// token meanwhile stays, and the index while it is gone already or still names the partition and
// r's session. Anything else is kept without an error, as is a transaction lost to a write at the
// same moment: the next push tries again. The session keeps naming the device, as after an
// account's deletion; registering again from it writes over that.
func (d *Devices) Forget(ctx context.Context, owner string, r device.Registration) error {
	_, err := d.client.TransactWriteItems(ctx, &dynamodb.TransactWriteItemsInput{TransactItems: []types.TransactWriteItem{
		{Delete: &types.Delete{
			TableName: aws.String(d.table), Key: deviceKey(owner, r.InstallationID),
			ConditionExpression:      aws.String("#token = :token AND #session = :session"),
			ExpressionAttributeNames: map[string]string{"#token": "token", "#session": "session"},
			ExpressionAttributeValues: map[string]types.AttributeValue{
				":token":   &types.AttributeValueMemberS{Value: r.Token},
				":session": &types.AttributeValueMemberS{Value: r.Session},
			},
		}},
		{Delete: &types.Delete{
			TableName: aws.String(d.table), Key: installationKey(r.InstallationID),
			ConditionExpression:      aws.String("attribute_not_exists(PK) OR (#owner = :owner AND #session = :session)"),
			ExpressionAttributeNames: map[string]string{"#owner": "owner", "#session": "session"},
			ExpressionAttributeValues: map[string]types.AttributeValue{
				":owner":   &types.AttributeValueMemberS{Value: owner},
				":session": &types.AttributeValueMemberS{Value: r.Session},
			},
		}},
	}})
	var cancelled *types.TransactionCanceledException
	if errors.As(err, &cancelled) && lostRace(cancelled) {
		return nil
	}
	if err != nil {
		return fmt.Errorf("forget a device: %w", err)
	}
	return nil
}

// liveSessions says which of the sessions, by key, still have their session item and have not
// ended by now, in Unix seconds: strongly consistent BatchGetItems of up to batchSize keys, what
// DynamoDB leaves unprocessed read again with a growing pause.
func (d *Devices) liveSessions(ctx context.Context, sessions []string, now int64) (map[string]bool, error) {
	live := map[string]bool{}
	var keys []map[string]types.AttributeValue
	seen := map[string]bool{}
	for _, session := range sessions {
		if !seen[session] {
			seen[session] = true
			keys = append(keys, sessionKey(session))
		}
	}
	for start := 0; start < len(keys); start += batchSize {
		pending := map[string]types.KeysAndAttributes{d.table: {
			Keys: keys[start:min(start+batchSize, len(keys))], ConsistentRead: aws.Bool(true),
			ProjectionExpression:     aws.String("PK, #expires"),
			ExpressionAttributeNames: map[string]string{"#expires": "expiresAt"},
		}}
		for attempt := 0; len(pending[d.table].Keys) > 0; attempt++ {
			if attempt == batchAttempts {
				return nil, errors.New("read the devices' sessions: DynamoDB kept keys unprocessed")
			}
			if err := backOff(ctx, attempt); err != nil {
				return nil, err
			}
			out, err := d.client.BatchGetItem(ctx, &dynamodb.BatchGetItemInput{RequestItems: pending})
			if err != nil {
				return nil, fmt.Errorf("read the devices' sessions: %w", err)
			}
			for _, item := range out.Responses[d.table] {
				var s struct {
					PK        string `dynamodbav:"PK"`
					ExpiresAt int64  `dynamodbav:"expiresAt"`
				}
				if err := attributevalue.UnmarshalMap(item, &s); err != nil {
					return nil, fmt.Errorf("read the devices' sessions: %w", err)
				}
				if s.ExpiresAt > now {
					live[strings.TrimPrefix(s.PK, "SESSION#")] = true
				}
			}
			pending = out.UnprocessedKeys
		}
	}
	return live, nil
}

// installationKey is the key of an installation's index.
func installationKey(installationID string) map[string]types.AttributeValue {
	return map[string]types.AttributeValue{
		"PK": &types.AttributeValueMemberS{Value: installationPrefix + installationID},
		"SK": &types.AttributeValueMemberS{Value: "INSTALLATION"},
	}
}
