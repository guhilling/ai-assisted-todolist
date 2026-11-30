package store

import (
	"context"
	"testing"
	"time"

	"github.com/guhilling/ai-assisted-todolist/serverless/internal/device"
)

func TestAnInstallationIsStillRegisteredOnlyWhereItsIndexNamesIt(t *testing.T) {
	// Checked just before each push: the index names the account and the session that have the
	// installation now.
	client, table := localTable(t)
	sessions, devices := NewSessions(client, table), NewDevices(client, table)
	ctx := context.Background()
	me, other := "taskfest-test-one@example.com", "taskfest-test-two@example.com"
	startApp(t, sessions, "mine", me, time.Now())
	register(t, devices, "mine", phoneOf(firstPhone, "a1"))
	read := device.Registration{Device: phoneOf(firstPhone, "a1"), Session: "mine"}
	still := func() bool {
		t.Helper()
		ok, err := devices.StillRegistered(ctx, OwnerKey(me), read)
		if err != nil {
			t.Fatal(err)
		}
		return ok
	}

	if !still() {
		t.Error("the device as registered is not")
	}
	if ok, _ := devices.StillRegistered(ctx, OwnerKey(other), read); ok {
		t.Error("registered in another account's partition")
	}

	// Signed in to another account on the same phone.
	startApp(t, sessions, "theirs", other, time.Now())
	register(t, devices, "theirs", phoneOf(firstPhone, "a1"))
	if still() {
		t.Error("still registered after another account took the installation")
	}
}

func TestASignedOutInstallationIsNoLongerRegistered(t *testing.T) {
	client, table := localTable(t)
	sessions, devices := NewSessions(client, table), NewDevices(client, table)
	me := "taskfest-test-one@example.com"
	startApp(t, sessions, "mine", me, time.Now())
	register(t, devices, "mine", phoneOf(firstPhone, "a1"))

	if err := sessions.DeleteSession(context.Background(), "mine"); err != nil {
		t.Fatal(err)
	}

	if ok, err := devices.StillRegistered(context.Background(), OwnerKey(me),
		device.Registration{Device: phoneOf(firstPhone, "a1"), Session: "mine"}); ok || err != nil {
		t.Errorf("%v, %v; want no longer", ok, err)
	}
}
