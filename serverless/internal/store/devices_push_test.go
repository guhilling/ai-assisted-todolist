package store

import (
	"context"
	"testing"
	"time"

	"github.com/guhilling/ai-assisted-todolist/serverless/internal/device"
)

func TestTheDevicesForAPushNameTheirSessions(t *testing.T) {
	// So that the push leaves out the device of the session that made the change.
	client, table := localTable(t)
	sessions, devices := NewSessions(client, table), NewDevices(client, table)
	me := "taskfest-test-one@example.com"
	startApp(t, sessions, "phone", me, time.Now())
	startApp(t, sessions, "tablet", me, time.Now())
	register(t, devices, "phone", phoneOf(firstPhone, "a1"))
	register(t, devices, "tablet", phoneOf(secondPhone, "b2"))

	got, err := devices.Registrations(context.Background(), OwnerKey(me))
	if err != nil {
		t.Fatal(err)
	}

	want := map[string]device.Registration{
		firstPhone:  {Device: phoneOf(firstPhone, "a1"), Session: "phone"},
		secondPhone: {Device: phoneOf(secondPhone, "b2"), Session: "tablet"},
	}
	if len(got) != len(want) {
		t.Fatalf("%+v", got)
	}
	for _, r := range got {
		if want[r.InstallationID] != r {
			t.Errorf("%+v; want %+v", r, want[r.InstallationID])
		}
	}
}

func TestADeviceWhoseTokenIsGoneIsForgottenWithItsIndex(t *testing.T) {
	client, table := localTable(t)
	sessions, devices := NewSessions(client, table), NewDevices(client, table)
	me := "taskfest-test-one@example.com"
	startApp(t, sessions, "phone", me, time.Now())
	register(t, devices, "phone", phoneOf(firstPhone, "a1"))

	if err := devices.Forget(context.Background(), OwnerKey(me),
		device.Registration{Device: phoneOf(firstPhone, "a1"), Session: "phone"}); err != nil {
		t.Fatal(err)
	}

	if got := deviceItems(t, client, table, me); len(got) != 0 {
		t.Errorf("devices left: %v", got)
	}
	if _, ok, err := devices.installation(context.Background(), firstPhone); err != nil || ok {
		t.Errorf("the installation's index is left: %v, %v", ok, err)
	}
	// The session lasts: the app registers its next token with it.
	register(t, devices, "phone", phoneOf(firstPhone, "c3"))
	if got := registered(t, devices, me); len(got) != 1 || got[0] != phoneOf(firstPhone, "c3") {
		t.Errorf("registered again: %+v", got)
	}
}

func TestADeviceThatRegisteredANewTokenSinceIsNotForgotten(t *testing.T) {
	// The push failed on the old token while the app registered its new one.
	client, table := localTable(t)
	sessions, devices := NewSessions(client, table), NewDevices(client, table)
	me := "taskfest-test-one@example.com"
	startApp(t, sessions, "phone", me, time.Now())
	register(t, devices, "phone", phoneOf(firstPhone, "old"))
	register(t, devices, "phone", phoneOf(firstPhone, "new"))

	if err := devices.Forget(context.Background(), OwnerKey(me),
		device.Registration{Device: phoneOf(firstPhone, "old"), Session: "phone"}); err != nil {
		t.Fatal(err)
	}

	if got := registered(t, devices, me); len(got) != 1 || got[0] != phoneOf(firstPhone, "new") {
		t.Errorf("registered: %+v; want the new token kept", got)
	}
	if _, ok, _ := devices.installation(context.Background(), firstPhone); !ok {
		t.Error("the installation's index went")
	}
}

func TestAnInstallationSignedInToAnotherAccountSinceKeepsItsIndex(t *testing.T) {
	client, table := localTable(t)
	sessions, devices := NewSessions(client, table), NewDevices(client, table)
	me, other := "taskfest-test-one@example.com", "taskfest-test-two@example.com"
	startApp(t, sessions, "mine", me, time.Now())
	startApp(t, sessions, "theirs", other, time.Now())
	register(t, devices, "mine", phoneOf(firstPhone, "a1"))
	register(t, devices, "theirs", phoneOf(firstPhone, "a1"))

	if err := devices.Forget(context.Background(), OwnerKey(me),
		device.Registration{Device: phoneOf(firstPhone, "a1"), Session: "mine"}); err != nil {
		t.Fatal(err)
	}

	if got := registered(t, devices, other); len(got) != 1 {
		t.Errorf("the other account's devices: %+v", got)
	}
	if it, ok, _ := devices.installation(context.Background(), firstPhone); !ok || it.Session != "theirs" {
		t.Errorf("the index: %+v, %v; want it still the other account's", it, ok)
	}
}
