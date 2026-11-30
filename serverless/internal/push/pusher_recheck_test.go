package push

import (
	"context"
	"errors"
	"slices"
	"sync"
	"testing"

	"github.com/guhilling/ai-assisted-todolist/serverless/internal/device"
)

// memInstallations says which installations are still where they were read, and records what it
// was asked.
type memInstallations struct {
	mu      sync.Mutex
	moved   map[string]bool
	failing map[string]bool
	asked   []string
}

func (m *memInstallations) StillRegistered(_ context.Context, owner string, r device.Registration) (bool, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.asked = append(m.asked, owner+" "+r.InstallationID+" "+r.Session)
	if m.failing[r.InstallationID] {
		return false, errors.New("DynamoDB is down")
	}
	return !m.moved[r.InstallationID], nil
}

func twoIPhones() (*memDevices, *memSender) {
	return &memDevices{registered: map[string][]device.Registration{owner: {
		registration("i1", device.IOS, "ios-1", device.English, "s1"),
		registration("i2", device.IOS, "ios-2", device.English, "s2"),
	}}}, newSender()
}

func TestADeviceSignedOutOrTakenOverSinceItWasReadGetsNoPush(t *testing.T) {
	// Signed out, or signed in to another account, between the read and the send: the
	// installation's index no longer names the owner and the session.
	devices, apns := twoIPhones()
	installations := &memInstallations{moved: map[string]bool{"i1": true}}
	p := &Pusher{Devices: devices, Installations: installations,
		Senders: map[device.Platform]Sender{device.IOS: apns}}

	if err := p.Push(context.Background(), Event{Owner: owner, Change: Change{TaskID: 7, Kind: Added,
		Description: "Buy milk"}}); err != nil {
		t.Fatal(err)
	}

	if got := apns.tokens(); !slices.Equal(got, []string{"ios-2"}) {
		t.Errorf("sent to %v; want the device still registered alone", got)
	}
	slices.Sort(installations.asked)
	if !slices.Equal(installations.asked, []string{owner + " i1 s1", owner + " i2 s2"}) {
		t.Errorf("asked %v", installations.asked)
	}
	if len(devices.forgotten) != 0 {
		t.Errorf("forgotten %v; a device that moved is not this push's to forget", devices.forgotten)
	}
}

func TestADeviceWhoseInstallationCannotBeReadIsNotSentTo(t *testing.T) {
	// Not sent blind; and as nobody got it, Lambda tries again.
	devices, apns := twoIPhones()
	p := &Pusher{Devices: devices, Installations: &memInstallations{failing: map[string]bool{"i1": true, "i2": true}},
		Senders: map[device.Platform]Sender{device.IOS: apns}}

	err := p.Push(context.Background(), Event{Owner: owner, Change: Change{TaskID: 7, Kind: Added,
		Description: "Buy milk"}})

	if err == nil || len(apns.tokens()) != 0 {
		t.Errorf("%v, sent to %v; want an error and nothing sent", err, apns.tokens())
	}
}
