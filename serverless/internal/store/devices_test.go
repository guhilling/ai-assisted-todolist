package store

import (
	"context"
	"errors"
	"strconv"
	"testing"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb/types"

	"github.com/guhilling/ai-assisted-todolist/serverless/internal/auth"
	"github.com/guhilling/ai-assisted-todolist/serverless/internal/device"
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
