package push

import (
	"context"
	"errors"
	"slices"
	"testing"

	"github.com/guhilling/ai-assisted-todolist/serverless/internal/board"
	"github.com/guhilling/ai-assisted-todolist/serverless/internal/device"
)

// memTasks is tasks as they are now, by owner and id, or a read that fails.
type memTasks struct {
	tasks   map[string]map[int64]board.Task
	failing bool
	read    []string
}

func (m *memTasks) Task(_ context.Context, owner string, id int64) (board.Task, bool, error) {
	m.read = append(m.read, owner)
	if m.failing {
		return board.Task{}, false, errors.New("DynamoDB is down")
	}
	t, ok := m.tasks[owner][id]
	return t, ok, nil
}

// oneIPhone is an owner with one iPhone, and its push service.
func oneIPhone() (*memDevices, *memSender) {
	return &memDevices{registered: map[string][]device.Registration{owner: {
		registration("i1", device.IOS, "ios-1", device.English, "s1"),
	}}}, newSender()
}

func TestAPushThatNoLongerHoldsIsNotSent(t *testing.T) {
	// Done, then reopened a moment later, the two events arriving the other way round: the done
	// one comes last, and the task is open.
	devices, apns := oneIPhone()
	tasks := &memTasks{tasks: map[string]map[int64]board.Task{owner: {7: {ID: 7, Description: "Buy milk",
		State: board.StateTodo}}}}
	p := &Pusher{Devices: devices, Tasks: tasks, Senders: map[device.Platform]Sender{device.IOS: apns}}

	err := p.Push(context.Background(), Event{Owner: owner, Change: Change{TaskID: 7, Kind: Done,
		Description: "Buy milk"}})

	if err != nil || len(apns.tokens()) != 0 {
		t.Errorf("%v, sent to %v; want nothing sent, and no retry", err, apns.tokens())
	}
	if !slices.Equal(tasks.read, []string{owner}) {
		t.Errorf("read %v; want the task in its owner's partition", tasks.read)
	}
}

func TestAPushSaysTheDescriptionTheTaskHasWhenItIsSent(t *testing.T) {
	devices, apns := oneIPhone()
	tasks := &memTasks{tasks: map[string]map[int64]board.Task{owner: {7: {ID: 7, Description: "Buy oat milk",
		State: board.StateTodo}}}}
	p := &Pusher{Devices: devices, Tasks: tasks, Senders: map[device.Platform]Sender{device.IOS: apns}}

	if err := p.Push(context.Background(), Event{Owner: owner, Change: Change{TaskID: 7, Kind: Added,
		Description: "Buy milk"}}); err != nil {
		t.Fatal(err)
	}

	if got := apns.sent["ios-1"].Body; got != "Added: Buy oat milk" {
		t.Errorf("%q", got)
	}
}

func TestADeletionIsSentWithTheDescriptionItHad(t *testing.T) {
	devices, apns := oneIPhone()
	p := &Pusher{Devices: devices, Tasks: &memTasks{}, Senders: map[device.Platform]Sender{device.IOS: apns}}

	if err := p.Push(context.Background(), Event{Owner: owner, Change: Change{TaskID: 7, Kind: Deleted,
		Description: "Buy milk"}}); err != nil {
		t.Fatal(err)
	}

	if got := apns.sent["ios-1"].Body; got != "Deleted: Buy milk" {
		t.Errorf("%q", got)
	}
}

func TestATaskThatCannotBeReadIsTriedAgain(t *testing.T) {
	// Nothing is sent yet, so a retry sends nothing twice.
	devices, apns := oneIPhone()
	p := &Pusher{Devices: devices, Tasks: &memTasks{failing: true}, Senders: map[device.Platform]Sender{device.IOS: apns}}

	if err := p.Push(context.Background(), Event{Owner: owner, Change: Change{TaskID: 7, Kind: Added,
		Description: "Buy milk"}}); err == nil || len(apns.tokens()) != 0 {
		t.Errorf("%v, sent to %v; want an error and nothing sent", err, apns.tokens())
	}
}
