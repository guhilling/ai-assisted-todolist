package push

import (
	"context"
	"errors"
	"runtime"
	"slices"
	"sync"
	"testing"
	"time"

	"github.com/guhilling/ai-assisted-todolist/serverless/internal/device"
)

// memDevices is an owner's registered devices in memory, and the ones forgotten.
type memDevices struct {
	mu         sync.Mutex
	registered map[string][]device.Registration
	forgotten  []string
	failing    bool
}

func (m *memDevices) Registrations(_ context.Context, owner string) ([]device.Registration, error) {
	if m.failing {
		return nil, errors.New("DynamoDB is down")
	}
	return m.registered[owner], nil
}

func (m *memDevices) Forget(_ context.Context, owner string, r device.Registration) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.forgotten = append(m.forgotten, owner+" "+r.InstallationID+" "+r.Token)
	return nil
}

// memSender is a push service that records what it delivered, by token, and answers some tokens
// with an error.
type memSender struct {
	mu      sync.Mutex
	sent    map[string]Message
	answers map[string]error
}

func newSender() *memSender {
	return &memSender{sent: map[string]Message{}, answers: map[string]error{}}
}

func (s *memSender) Send(_ context.Context, token string, m Message) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.answers[token]; err != nil {
		return err
	}
	s.sent[token] = m
	return nil
}

func (s *memSender) tokens() []string {
	s.mu.Lock()
	defer s.mu.Unlock()
	var out []string
	for t := range s.sent {
		out = append(out, t)
	}
	slices.Sort(out)
	return out
}

func registration(id string, platform device.Platform, token string, language device.Language, session string) device.Registration {
	return device.Registration{Device: device.Device{InstallationID: id, Platform: platform, Token: token,
		Language: language}, Session: session}
}

const owner = "USER#abc"

func TestAChangeIsPushedToEveryDeviceOfTheOwnerButTheOneThatMadeIt(t *testing.T) {
	devices := &memDevices{registered: map[string][]device.Registration{owner: {
		registration("i1", device.IOS, "ios-1", device.German, "s1"),
		registration("i2", device.IOS, "ios-2", device.English, "s2"),
		registration("a1", device.Android, "android-1", device.English, "s3"),
	}, "USER#other": {registration("o1", device.IOS, "ios-other", device.English, "s9")}}}
	apns, fcm := newSender(), newSender()
	p := &Pusher{Devices: devices, Senders: map[device.Platform]Sender{device.IOS: apns, device.Android: fcm}}

	err := p.Push(context.Background(), Event{Owner: owner, Change: Change{TaskID: 7, Kind: Added,
		Description: "Buy milk", ExceptSession: "s2"}})

	if err != nil {
		t.Fatal(err)
	}
	if got := apns.tokens(); !slices.Equal(got, []string{"ios-1"}) {
		t.Errorf("APNs got %v; want the German iPhone alone", got)
	}
	if got := fcm.tokens(); !slices.Equal(got, []string{"android-1"}) {
		t.Errorf("FCM got %v", got)
	}
	if got := apns.sent["ios-1"].Body; got != "Neu: Buy milk" {
		t.Errorf("the iPhone's push says %q; want it in German", got)
	}
	if got := fcm.sent["android-1"]; got.Body != "Added: Buy milk" || got.CollapseID != "task-7" {
		t.Errorf("the Android's push is %+v", got)
	}
}

func TestAChangeFromTheWebsiteIsPushedToEveryDevice(t *testing.T) {
	devices := &memDevices{registered: map[string][]device.Registration{owner: {
		registration("i1", device.IOS, "ios-1", device.English, "s1"),
		registration("i2", device.IOS, "ios-2", device.English, "s2"),
	}}}
	apns := newSender()
	p := &Pusher{Devices: devices, Senders: map[device.Platform]Sender{device.IOS: apns}}

	if err := p.Push(context.Background(), Event{Owner: owner, Change: Change{TaskID: 7, Kind: Done,
		Description: "Buy milk"}}); err != nil {
		t.Fatal(err)
	}

	if got := apns.tokens(); !slices.Equal(got, []string{"ios-1", "ios-2"}) {
		t.Errorf("APNs got %v", got)
	}
}

func TestADeviceWhosePushServiceIsNotConfiguredIsSkipped(t *testing.T) {
	// An environment without APNs' key, or without Firebase: the other platform still gets it.
	devices := &memDevices{registered: map[string][]device.Registration{owner: {
		registration("i1", device.IOS, "ios-1", device.English, "s1"),
		registration("a1", device.Android, "android-1", device.English, "s2"),
	}}}
	fcm := newSender()
	p := &Pusher{Devices: devices, Senders: map[device.Platform]Sender{device.Android: fcm}}

	if err := p.Push(context.Background(), Event{Owner: owner, Change: Change{TaskID: 7, Kind: Added,
		Description: "Buy milk"}}); err != nil {
		t.Fatal(err)
	}

	if got := fcm.tokens(); !slices.Equal(got, []string{"android-1"}) {
		t.Errorf("FCM got %v", got)
	}
}

func TestADeviceWhoseTokenThePushServiceNoLongerKnowsIsForgotten(t *testing.T) {
	devices := &memDevices{registered: map[string][]device.Registration{owner: {
		registration("i1", device.IOS, "ios-gone", device.English, "s1"),
		registration("i2", device.IOS, "ios-2", device.English, "s2"),
	}}}
	apns := newSender()
	apns.answers["ios-gone"] = ErrGone
	p := &Pusher{Devices: devices, Senders: map[device.Platform]Sender{device.IOS: apns}}

	if err := p.Push(context.Background(), Event{Owner: owner, Change: Change{TaskID: 7, Kind: Added,
		Description: "Buy milk"}}); err != nil {
		t.Fatal(err)
	}

	if !slices.Equal(devices.forgotten, []string{owner + " i1 ios-gone"}) {
		t.Errorf("forgotten: %v", devices.forgotten)
	}
	if got := apns.tokens(); !slices.Equal(got, []string{"ios-2"}) {
		t.Errorf("APNs got %v", got)
	}
}

func TestAFailedSendIsNotTriedAgainOnceAnotherDeviceGotThePush(t *testing.T) {
	// Lambda's retry would send the push to every device again, and the one that got it would show
	// it twice: a failure where another device got it is logged, and the push counts as sent.
	devices := &memDevices{registered: map[string][]device.Registration{owner: {
		registration("i1", device.IOS, "ios-1", device.English, "s1"),
		registration("i2", device.IOS, "ios-2", device.English, "s2"),
	}}}
	apns := newSender()
	apns.answers["ios-1"] = errors.New("APNs answered 503")
	p := &Pusher{Devices: devices, Senders: map[device.Platform]Sender{device.IOS: apns}}

	err := p.Push(context.Background(), Event{Owner: owner, Change: Change{TaskID: 7, Kind: Added,
		Description: "Buy milk"}})

	if err != nil {
		t.Errorf("%v; want the push counted as sent", err)
	}
	if len(devices.forgotten) != 0 {
		t.Errorf("forgotten: %v; a failure that may pass is no reason to forget a device", devices.forgotten)
	}
}

func TestAPushNoDeviceGotIsTriedAgain(t *testing.T) {
	// Nobody has it yet, so Lambda's retry sends nothing twice.
	devices := &memDevices{registered: map[string][]device.Registration{owner: {
		registration("i1", device.IOS, "ios-1", device.English, "s1"),
		registration("i2", device.IOS, "ios-gone", device.English, "s2"),
	}}}
	apns := newSender()
	apns.answers["ios-1"] = errors.New("APNs answered 503")
	apns.answers["ios-gone"] = ErrGone
	p := &Pusher{Devices: devices, Senders: map[device.Platform]Sender{device.IOS: apns}}

	if err := p.Push(context.Background(), Event{Owner: owner, Change: Change{TaskID: 7, Kind: Added,
		Description: "Buy milk"}}); err == nil {
		t.Error("no error; want one, for Lambda to try again")
	}
}

func TestDevicesThatCannotBeReadAreTriedAgain(t *testing.T) {
	p := &Pusher{Devices: &memDevices{failing: true}, Senders: map[device.Platform]Sender{device.IOS: newSender()}}

	if err := p.Push(context.Background(), Event{Owner: owner, Change: Change{TaskID: 7, Kind: Added,
		Description: "Buy milk"}}); err == nil {
		t.Error("no error; want one, for Lambda to try again")
	}
}

func TestAnOwnerWithoutDevicesGetsNothing(t *testing.T) {
	apns := newSender()
	p := &Pusher{Devices: &memDevices{}, Senders: map[device.Platform]Sender{device.IOS: apns}}

	if err := p.Push(context.Background(), Event{Owner: owner, Change: Change{TaskID: 7, Kind: Added,
		Description: "Buy milk"}}); err != nil || len(apns.tokens()) != 0 {
		t.Errorf("%v, sent %v", err, apns.tokens())
	}
}

// slowSender counts how many sends run at once.
type slowSender struct {
	mu            sync.Mutex
	running, most int
	release       chan struct{}
}

func (s *slowSender) Send(context.Context, string, Message) error {
	s.mu.Lock()
	s.running++
	s.most = max(s.most, s.running)
	s.mu.Unlock()
	<-s.release
	s.mu.Lock()
	s.running--
	s.mu.Unlock()
	return nil
}

func TestDevicesArePushedToInParallelWithABound(t *testing.T) {
	var many []device.Registration
	for i := range 20 {
		id := string(rune('a' + i))
		many = append(many, registration(id, device.IOS, "token-"+id, device.English, "s"+id))
	}
	sender := &slowSender{release: make(chan struct{})}
	p := &Pusher{Devices: &memDevices{registered: map[string][]device.Registration{owner: many}},
		Senders: map[device.Platform]Sender{device.IOS: sender}, Parallel: 3}
	done := make(chan error)
	go func() {
		done <- p.Push(context.Background(), Event{Owner: owner, Change: Change{TaskID: 7, Kind: Added,
			Description: "Buy milk"}})
	}()
	// The bound's worth start at once, and the next waits for one of them to finish.
	deadline := time.Now().Add(5 * time.Second)
	for sender.atOnce() < 3 && time.Now().Before(deadline) {
		runtime.Gosched()
	}
	for range many {
		sender.release <- struct{}{}
	}

	if err := <-done; err != nil {
		t.Fatal(err)
	}
	if sender.most != 3 {
		t.Errorf("at most %d at once; want the bound, 3", sender.most)
	}
}

func (s *slowSender) atOnce() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.running
}
