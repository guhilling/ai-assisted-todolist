package store

import (
	"context"
	"errors"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb/types"

	"github.com/guhilling/ai-assisted-todolist/serverless/internal/auth"
	"github.com/guhilling/ai-assisted-todolist/serverless/internal/device"
	"github.com/guhilling/ai-assisted-todolist/serverless/internal/identity"
)

const (
	firstPhone  = "3f2b8c1e-9a4d-4e7f-8b6a-2c5d1e0f9a7b"
	secondPhone = "7c9e6679-7425-40de-944b-e07fc1f90ae7"
)

// phoneOf is a device with installation id, as an iPhone registers it.
func phoneOf(installationID, token string) device.Device {
	return device.Device{InstallationID: installationID, Platform: device.IOS, Token: token, Language: device.German}
}

// register registers d with the app session key, failing the test on any error.
func register(t *testing.T, devices *Devices, key string, d device.Device) {
	t.Helper()
	if err := devices.Register(context.Background(), key, d); err != nil {
		t.Fatal(err)
	}
}

// registered is the devices of email's account that have not expired.
func registered(t *testing.T, devices *Devices, email string) []device.Device {
	t.Helper()
	got, err := devices.Registered(context.Background(), OwnerKey(email))
	if err != nil {
		t.Fatal(err)
	}
	return got
}

// deviceItems is the DEVICE# items in email's partition, expired or not.
func deviceItems(t *testing.T, client *dynamodb.Client, table, email string) map[string]map[string]types.AttributeValue {
	t.Helper()
	items := map[string]map[string]types.AttributeValue{}
	for _, item := range partition(t, client, table, email) {
		if sk := item["SK"].(*types.AttributeValueMemberS).Value; len(sk) > 7 && sk[:7] == "DEVICE#" {
			items[sk[7:]] = item
		}
	}
	return items
}

// sessionAttribute is the named attribute of the session item for key, or nil.
func sessionAttribute(t *testing.T, client *dynamodb.Client, table, key, name string) types.AttributeValue {
	t.Helper()
	out, err := client.GetItem(context.Background(), &dynamodb.GetItemInput{TableName: aws.String(table),
		Key: sessionKey(key), ConsistentRead: aws.Bool(true)})
	if err != nil {
		t.Fatal(err)
	}
	return out.Item[name]
}

func TestARegisteredDeviceIsKeptInItsOwnersPartitionUntilItsSessionEnds(t *testing.T) {
	client, table := localTable(t)
	sessions, devices := NewSessions(client, table), NewDevices(client, table)
	me := "taskfest-test-one@example.com"
	created := time.Unix(time.Now().Unix(), 0)
	startApp(t, sessions, "phone", me, created)

	register(t, devices, "phone", phoneOf(firstPhone, "a1b2"))

	if got := registered(t, devices, me); len(got) != 1 || got[0] != phoneOf(firstPhone, "a1b2") {
		t.Fatalf("registered: %+v", got)
	}
	item := deviceItems(t, client, table, me)[firstPhone]
	if item == nil {
		t.Fatal("no DEVICE# item in the owner's partition")
	}
	expires := item["expiresAt"].(*types.AttributeValueMemberN).Value
	if want := strconv.FormatInt(created.Add(auth.AppLifetime).Unix(), 10); expires != want {
		t.Errorf("the device expires at %s; want the session's end, %s", expires, want)
	}
	if s := item["session"].(*types.AttributeValueMemberS).Value; s != "phone" {
		t.Errorf("the device names session %q", s)
	}
	if named := sessionAttribute(t, client, table, "phone", "device"); named == nil ||
		named.(*types.AttributeValueMemberS).Value != firstPhone {
		t.Errorf("the session names device %v", named)
	}
}

func TestRegisteringAgainUpdatesTheTokenAndLanguage(t *testing.T) {
	client, table := localTable(t)
	sessions, devices := NewSessions(client, table), NewDevices(client, table)
	me := "taskfest-test-one@example.com"
	startApp(t, sessions, "phone", me, time.Now())
	register(t, devices, "phone", phoneOf(firstPhone, "old"))

	renewed := phoneOf(firstPhone, "new")
	renewed.Language = device.English
	register(t, devices, "phone", renewed)

	if got := registered(t, devices, me); len(got) != 1 || got[0] != renewed {
		t.Errorf("registered: %+v", got)
	}
}

func TestSigningOutRemovesTheSessionsDevice(t *testing.T) {
	client, table := localTable(t)
	sessions, devices := NewSessions(client, table), NewDevices(client, table)
	me := "taskfest-test-one@example.com"
	startApp(t, sessions, "phone", me, time.Now())
	startApp(t, sessions, "tablet", me, time.Now())
	register(t, devices, "phone", phoneOf(firstPhone, "a1"))
	register(t, devices, "tablet", phoneOf(secondPhone, "b2"))

	if err := sessions.DeleteSession(context.Background(), "phone"); err != nil {
		t.Fatal(err)
	}

	if got := registered(t, devices, me); len(got) != 1 || got[0].InstallationID != secondPhone {
		t.Errorf("registered: %+v; want the other session's device alone", got)
	}
}

func TestASessionHasOneDeviceSoRegisteringAnotherRemovesTheFirst(t *testing.T) {
	client, table := localTable(t)
	sessions, devices := NewSessions(client, table), NewDevices(client, table)
	me := "taskfest-test-one@example.com"
	startApp(t, sessions, "phone", me, time.Now())
	register(t, devices, "phone", phoneOf(firstPhone, "a1"))

	register(t, devices, "phone", phoneOf(secondPhone, "b2"))

	if got := deviceItems(t, client, table, me); len(got) != 1 || got[secondPhone] == nil {
		t.Errorf("devices: %v; want the second alone", got)
	}
}

func TestSigningInAgainOnTheSamePhoneMovesItsDeviceToTheNewSession(t *testing.T) {
	client, table := localTable(t)
	sessions, devices := NewSessions(client, table), NewDevices(client, table)
	ctx := context.Background()
	me := "taskfest-test-one@example.com"
	startApp(t, sessions, "before", me, time.Now().Add(-time.Hour))
	register(t, devices, "before", phoneOf(firstPhone, "a1"))
	startApp(t, sessions, "after", me, time.Now())

	register(t, devices, "after", phoneOf(firstPhone, "a2"))
	// The earlier session, still alive, registers another device: the first is the new
	// session's by now, and stays.
	register(t, devices, "before", phoneOf(secondPhone, "b1"))
	if err := sessions.DeleteSession(ctx, "before"); err != nil {
		t.Fatal(err)
	}

	if got := registered(t, devices, me); len(got) != 1 || got[0] != phoneOf(firstPhone, "a2") {
		t.Fatalf("registered: %+v; want the phone, under the new session alone", got)
	}
	if err := sessions.DeleteSession(ctx, "after"); err != nil {
		t.Fatal(err)
	}
	if got := deviceItems(t, client, table, me); len(got) != 0 {
		t.Errorf("devices left after both sessions ended: %v", got)
	}
}

func TestADeviceIsRegisteredOnlyWithAnAppSessionThatLasts(t *testing.T) {
	client, table := localTable(t)
	sessions, devices := NewSessions(client, table), NewDevices(client, table)
	ctx := context.Background()
	me := "taskfest-test-one@example.com"
	signIn(t, sessions, "website", me)
	startApp(t, sessions, "ended", me, time.Now().Add(-auth.AppLifetime-time.Minute))
	startApp(t, sessions, "signed-out", me, time.Now())
	if err := sessions.DeleteSession(ctx, "signed-out"); err != nil {
		t.Fatal(err)
	}

	for _, key := range []string{"never", "website", "ended", "signed-out"} {
		if err := devices.Register(ctx, key, phoneOf(firstPhone, "a1")); !errors.Is(err, device.ErrNoSession) {
			t.Errorf("session %q: got %v; want ErrNoSession", key, err)
		}
	}
	if got := deviceItems(t, client, table, me); len(got) != 0 {
		t.Errorf("devices: %v", got)
	}
}

func TestADeviceWhoseSessionHasEndedIsNotRegisteredAnyMoreBeforeTTLDeletesIt(t *testing.T) {
	client, table := localTable(t)
	sessions, devices := NewSessions(client, table), NewDevices(client, table)
	me := "taskfest-test-one@example.com"
	// A session with a minute left.
	startApp(t, sessions, "phone", me, time.Now().Add(-auth.AppLifetime+time.Minute))
	register(t, devices, "phone", phoneOf(firstPhone, "a1"))

	devices.now = func() time.Time { return time.Now().Add(2 * time.Minute) }

	if got := registered(t, devices, me); len(got) != 0 {
		t.Errorf("registered: %+v; want none once the session's end has passed", got)
	}
}

func TestDeletingAnAccountRemovesItsDevices(t *testing.T) {
	client, table := localTable(t)
	ctx := context.Background()
	sessions, devices := NewSessions(client, table), NewDevices(client, table)
	me, them := "taskfest-test-one@example.com", "taskfest-test-two@example.com"
	startApp(t, sessions, "mine", me, time.Now().Add(-time.Minute))
	startApp(t, sessions, "theirs", them, time.Now().Add(-time.Minute))
	register(t, devices, "mine", phoneOf(firstPhone, "a1"))
	register(t, devices, "theirs", phoneOf(secondPhone, "b2"))
	accounts := NewAccounts(client, table)

	if err := accounts.Mark(ctx, me); err != nil {
		t.Fatal(err)
	}
	if err := accounts.Finish(ctx, me); err != nil {
		t.Fatal(err)
	}

	if left := partition(t, client, table, me); len(left) != 0 {
		t.Errorf("left: %v", left)
	}
	if got := registered(t, devices, them); len(got) != 1 {
		t.Errorf("another account's devices: %+v", got)
	}
}

func TestDeletingAnAccountRemovesItsInstallationsIndexesButNotOneAnotherAccountHasSince(t *testing.T) {
	client, table := localTable(t)
	ctx := context.Background()
	sessions, devices := NewSessions(client, table), NewDevices(client, table)
	me, them := "taskfest-test-one@example.com", "taskfest-test-two@example.com"
	// My two phones; the second's index then names them, as a registration of theirs landing
	// between the deletion's read of my device and its delete would leave it.
	startApp(t, sessions, "mine", me, time.Now().Add(-time.Hour))
	register(t, devices, "mine", phoneOf(firstPhone, "a1"))
	startApp(t, sessions, "my second", me, time.Now().Add(-time.Hour))
	register(t, devices, "my second", phoneOf(secondPhone, "a2"))
	theirs := installationIndex(t, client, table, secondPhone)
	theirs["owner"] = &types.AttributeValueMemberS{Value: OwnerKey(them)}
	theirs["session"] = &types.AttributeValueMemberS{Value: "theirs"}
	if _, err := client.PutItem(ctx, &dynamodb.PutItemInput{TableName: aws.String(table), Item: theirs}); err != nil {
		t.Fatal(err)
	}
	accounts := NewAccounts(client, table)

	if err := accounts.Mark(ctx, me); err != nil {
		t.Fatal(err)
	}
	if err := accounts.Finish(ctx, me); err != nil {
		t.Fatal(err)
	}

	if index := installationIndex(t, client, table, firstPhone); index != nil {
		t.Errorf("my phone's index outlived my account: %v", index)
	}
	index := installationIndex(t, client, table, secondPhone)
	if index == nil || index["owner"].(*types.AttributeValueMemberS).Value != OwnerKey(them) {
		t.Errorf("their phone's index: %v; want it kept, theirs", index)
	}
}

// failingIndexDelete is a table whose first delete of an installation's index fails, as a
// DynamoDB that is briefly unavailable would.
type failingIndexDelete struct {
	AccountsAPI
	failed bool
}

func (f *failingIndexDelete) DeleteItem(ctx context.Context, in *dynamodb.DeleteItemInput, opts ...func(*dynamodb.Options)) (*dynamodb.DeleteItemOutput, error) {
	if sk, ok := in.Key["SK"].(*types.AttributeValueMemberS); ok && !f.failed && sk.Value == "INSTALLATION" {
		f.failed = true
		return nil, errors.New("the table is briefly unavailable")
	}
	return f.AccountsAPI.DeleteItem(ctx, in, opts...)
}

func TestADeletionWhoseIndexDeleteFailedDeletesTheIndexWhenFinished(t *testing.T) {
	client, table := localTable(t)
	ctx := context.Background()
	sessions, devices := NewSessions(client, table), NewDevices(client, table)
	me := "taskfest-test-one@example.com"
	startApp(t, sessions, "mine", me, time.Now().Add(-time.Hour))
	register(t, devices, "mine", phoneOf(firstPhone, "a1"))
	if err := NewAccounts(client, table).Mark(ctx, me); err != nil {
		t.Fatal(err)
	}

	if err := NewAccounts(&failingIndexDelete{AccountsAPI: client}, table).Finish(ctx, me); err == nil {
		t.Fatal("the failed delete went unreported")
	}
	if err := NewAccounts(client, table).Finish(ctx, me); err != nil {
		t.Fatal(err)
	}

	if index := installationIndex(t, client, table, firstPhone); index != nil {
		t.Errorf("the index outlived the finished deletion: %v", index)
	}
}

// installationIndex is the item that says which account and session have the installation id,
// or nil when none has.
func installationIndex(t *testing.T, client *dynamodb.Client, table, installationID string) map[string]types.AttributeValue {
	t.Helper()
	out, err := client.GetItem(context.Background(), &dynamodb.GetItemInput{TableName: aws.String(table),
		Key: installationKey(installationID), ConsistentRead: aws.Bool(true)})
	if err != nil {
		t.Fatal(err)
	}
	return out.Item
}

func TestAnInstallationIsOneDeviceOfOneAccountAtATime(t *testing.T) {
	client, table := localTable(t)
	sessions, devices := NewSessions(client, table), NewDevices(client, table)
	ctx := context.Background()
	me, them := "taskfest-test-one@example.com", "taskfest-test-two@example.com"
	// I sign out without reaching the backend, so my session lives on; they sign in on the
	// same phone.
	startApp(t, sessions, "mine", me, time.Now().Add(-time.Hour))
	register(t, devices, "mine", phoneOf(firstPhone, "a1"))
	startApp(t, sessions, "theirs", them, time.Now())

	register(t, devices, "theirs", phoneOf(firstPhone, "a2"))

	if got := registered(t, devices, me); len(got) != 0 {
		t.Errorf("my devices: %+v; want none, the phone is theirs now", got)
	}
	if got := registered(t, devices, them); len(got) != 1 || got[0] != phoneOf(firstPhone, "a2") {
		t.Errorf("their devices: %+v", got)
	}
	index := installationIndex(t, client, table, firstPhone)
	if index == nil || index["owner"].(*types.AttributeValueMemberS).Value != OwnerKey(them) ||
		index["session"].(*types.AttributeValueMemberS).Value != "theirs" {
		t.Fatalf("the installation's index: %v", index)
	}
	if err := sessions.DeleteSession(ctx, "mine"); err != nil {
		t.Fatal(err)
	}
	if got := registered(t, devices, them); len(got) != 1 {
		t.Errorf("my late sign-out took their device: %+v", got)
	}
	if err := sessions.DeleteSession(ctx, "theirs"); err != nil {
		t.Fatal(err)
	}
	if got, index := deviceItems(t, client, table, them), installationIndex(t, client, table, firstPhone); len(got) != 0 ||
		index != nil {
		t.Errorf("after their sign-out: devices %v, index %v", got, index)
	}
}

func TestASessionsEarlierDeviceGoesWithItsIndex(t *testing.T) {
	client, table := localTable(t)
	sessions, devices := NewSessions(client, table), NewDevices(client, table)
	me := "taskfest-test-one@example.com"
	startApp(t, sessions, "phone", me, time.Now())
	register(t, devices, "phone", phoneOf(firstPhone, "a1"))

	register(t, devices, "phone", phoneOf(secondPhone, "b2"))

	if installationIndex(t, client, table, firstPhone) != nil || installationIndex(t, client, table, secondPhone) == nil {
		t.Error("the index does not follow the session's device")
	}
}

// failingDeletes is a table whose first delete of an item with a sort key that starts with
// prefix fails, as a DynamoDB that is briefly unavailable would.
type failingDeletes struct {
	ItemAPI
	prefix string
	failed bool
}

func (f *failingDeletes) DeleteItem(ctx context.Context, in *dynamodb.DeleteItemInput, opts ...func(*dynamodb.Options)) (*dynamodb.DeleteItemOutput, error) {
	if sk, ok := in.Key["SK"].(*types.AttributeValueMemberS); ok && !f.failed && strings.HasPrefix(sk.Value, f.prefix) {
		f.failed = true
		return nil, errors.New("the table is briefly unavailable")
	}
	return f.ItemAPI.DeleteItem(ctx, in, opts...)
}

func TestASignOutThatFailedHalfWayLeavesNothingThatIsPushedTo(t *testing.T) {
	for _, prefix := range []string{"DEVICE#", "INSTALLATION", "SESSION#"} {
		client, table := localTable(t)
		ctx := context.Background()
		me := "taskfest-test-one@example.com"
		startApp(t, NewSessions(client, table), "phone", me, time.Now())
		devices := NewDevices(client, table)
		register(t, devices, "phone", phoneOf(firstPhone, "a1"))
		sessions := NewSessions(&failingDeletes{ItemAPI: client, prefix: prefix}, table)

		if err := sessions.DeleteSession(ctx, "phone"); err == nil {
			t.Errorf("%s: the failed delete went unreported", prefix)
		}

		if _, ok, _ := sessions.GetSession(ctx, "phone"); ok {
			t.Errorf("%s: the session outlived the sign-out", prefix)
		}
		if got := registered(t, devices, me); len(got) != 0 {
			t.Errorf("%s: a push would still go to %+v", prefix, got)
		}
	}
}

func TestFinishingADeletionKeepsTheDeviceOfASessionSignedInSince(t *testing.T) {
	client, table := localTable(t)
	ctx := context.Background()
	accounts, sessions, devices := NewAccounts(client, table), NewSessions(client, table), NewDevices(client, table)
	marked := time.Now().Add(-time.Hour).Truncate(time.Second)
	accounts.now = func() time.Time { return marked }
	put(t, client, table, map[string]any{"PK": OwnerKey(one), "SK": "TASK#00000001", "id": 1})
	startApp(t, sessions, "before", one, marked.Add(-time.Minute))
	register(t, devices, "before", phoneOf(firstPhone, "a1"))
	if err := accounts.Mark(ctx, one); err != nil {
		t.Fatal(err)
	}
	startApp(t, sessions, "since", one, marked.Add(time.Minute))
	register(t, devices, "since", phoneOf(secondPhone, "b2"))

	if err := accounts.Finish(ctx, one); err != nil {
		t.Fatal(err)
	}

	if got := registered(t, devices, one); len(got) != 1 || got[0].InstallationID != secondPhone {
		t.Errorf("devices: %+v; want the one of the session signed in since alone", got)
	}
}

func TestAReplayKeepsTheDeviceOfASessionSignedInSinceTheDeletion(t *testing.T) {
	client, table := localTable(t)
	ctx := context.Background()
	sessions, devices := NewSessions(client, table), NewDevices(client, table)
	deleted := time.Now().Add(-time.Hour).Truncate(time.Second)
	startApp(t, sessions, "since", one, deleted.Add(time.Minute))
	register(t, devices, "since", phoneOf(firstPhone, "a1"))

	again, err := NewAccounts(client, table).Reapply(ctx, identity.EmailHash(one), deleted)

	if err != nil || again {
		t.Errorf("reapplied %v, %v; want nothing left over", again, err)
	}
	if metaOf(t, client, table, one) != nil {
		t.Error("a device registered since the deletion was marked as left over")
	}
	if got := registered(t, devices, one); len(got) != 1 {
		t.Errorf("devices: %+v", got)
	}
}

// changesIndexOnRead is a table on which, the first time a registration reads the index of
// installationID, that index and its device are written over to name session, as a registration
// racing it would: the read is out of date before the transaction is sent.
type changesIndexOnRead struct {
	*dynamodb.Client
	t                                  *testing.T
	table, installationID, owner, sess string
	done                               bool
}

func (c *changesIndexOnRead) GetItem(ctx context.Context, in *dynamodb.GetItemInput, opts ...func(*dynamodb.Options)) (*dynamodb.GetItemOutput, error) {
	out, err := c.Client.GetItem(ctx, in, opts...)
	if pk, ok := in.Key["PK"].(*types.AttributeValueMemberS); ok && !c.done && pk.Value == "INSTALLATION#"+c.installationID {
		c.done = true
		expires := time.Now().Add(time.Hour).Unix()
		put(c.t, c.Client, c.table, map[string]any{"PK": pk.Value, "SK": "INSTALLATION", "owner": c.owner,
			"session": c.sess, "expiresAt": expires})
		put(c.t, c.Client, c.table, map[string]any{"PK": c.owner, "SK": devicePrefix + c.installationID,
			"platform": "IOS", "token": "a1", "language": "de", "session": c.sess, "expiresAt": expires})
	}
	return out, err
}

func TestASkippedEarlierDeviceIsCheckedToBeAsReadWhenTheRegistrationIsWritten(t *testing.T) {
	client, table := localTable(t)
	sessions := NewSessions(client, table)
	me := "taskfest-test-one@example.com"
	startApp(t, sessions, "phone", me, time.Now())
	startApp(t, sessions, "other", me, time.Now())
	register(t, NewDevices(client, table), "phone", phoneOf(firstPhone, "a1"))
	// Another session takes the phone's first installation: "phone" no longer has it.
	register(t, NewDevices(client, table), "other", phoneOf(firstPhone, "a2"))
	// While "phone" registers its second, the first comes back to it, after it was read.
	racing := &changesIndexOnRead{Client: client, t: t, table: table, installationID: firstPhone,
		owner: OwnerKey(me), sess: "phone"}

	register(t, NewDevices(racing, table), "phone", phoneOf(secondPhone, "b1"))

	if index := installationIndex(t, client, table, firstPhone); index != nil {
		t.Errorf("the first installation's index outlived its session's next device: %v", index)
	}
	if got := deviceItems(t, client, table, me); len(got) != 1 || got[secondPhone] == nil {
		t.Errorf("devices: %v; want the second alone", got)
	}
}

// recordsQueries is a table that remembers the queries sent to it and finds nothing.
type recordsQueries struct {
	DevicesAPI
	queries []*dynamodb.QueryInput
}

func (r *recordsQueries) Query(_ context.Context, in *dynamodb.QueryInput, _ ...func(*dynamodb.Options)) (*dynamodb.QueryOutput, error) {
	r.queries = append(r.queries, in)
	return &dynamodb.QueryOutput{}, nil
}

func TestTheDevicesForAPushAreReadStronglyConsistent(t *testing.T) {
	table := &recordsQueries{}

	if _, err := NewDevices(table, "taskfest-test").Registered(context.Background(), OwnerKey(one)); err != nil {
		t.Fatal(err)
	}

	if len(table.queries) != 1 || !aws.ToBool(table.queries[0].ConsistentRead) {
		t.Errorf("queries: %+v; want one, strongly consistent", table.queries)
	}
}

func TestADeviceIsPushedToOnlyWhileItsSessionItemExists(t *testing.T) {
	client, table := localTable(t)
	sessions, devices := NewSessions(client, table), NewDevices(client, table)
	me := "taskfest-test-one@example.com"
	startApp(t, sessions, "gone", me, time.Now())
	startApp(t, sessions, "lives", me, time.Now())
	register(t, devices, "gone", phoneOf(firstPhone, "a1"))
	register(t, devices, "lives", phoneOf(secondPhone, "b2"))
	// The session item went, and nothing else did, as when a sign-out failed after it.
	if _, err := client.DeleteItem(context.Background(), &dynamodb.DeleteItemInput{TableName: aws.String(table),
		Key: sessionKey("gone")}); err != nil {
		t.Fatal(err)
	}

	if got := registered(t, devices, me); len(got) != 1 || got[0].InstallationID != secondPhone {
		t.Errorf("registered: %+v; want the device of the session that lives alone", got)
	}
}
