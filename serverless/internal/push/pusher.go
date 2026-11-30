package push

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"sync"

	"github.com/guhilling/ai-assisted-todolist/serverless/internal/board"
	"github.com/guhilling/ai-assisted-todolist/serverless/internal/device"
)

// Devices is where the push function finds an owner's devices, and forgets one whose token its
// push service no longer knows: internal/store's Devices, or a test's.
type Devices interface {
	// Registrations is the devices of the partition owner whose session lasts.
	Registrations(ctx context.Context, owner string) ([]device.Registration, error)
	// Forget deletes the device r of the partition owner, unless it has registered another token
	// or session since.
	Forget(ctx context.Context, owner string, r device.Registration) error
}

// Installations says, just before a push is sent to a device, whether it is still where it was
// read: internal/store's Devices, or a test's.
type Installations interface {
	// StillRegistered says whether the installation of r still belongs to the partition owner
	// and to r's session, read strongly consistent.
	StillRegistered(ctx context.Context, owner string, r device.Registration) (bool, error)
}

// Tasks is where the push function reads a task as it is when the push is sent, by its owner's
// partition key: internal/store's Current, or a test's.
type Tasks interface {
	Task(ctx context.Context, owner string, id int64) (board.Task, bool, error)
}

// Sender delivers a push to one device by its token, at one push service: APNs (internal/push/apns)
// or FCM (internal/push/fcm). ErrGone says the service no longer knows the token.
type Sender interface {
	Send(ctx context.Context, token string, m Message) error
}

// ErrGone is a push refused because its push service no longer knows the device's token: the app
// was removed, or the token is not one. The device is forgotten; the app registers a new token
// the next time it is signed in.
var ErrGone = errors.New("the push service does not know the device's token")

// DefaultParallel is how many devices a push is sent to at once when Pusher.Parallel is not set:
// a person has a few, so more is never waited for.
const DefaultParallel = 8

// Pusher sends a change to every device of its owner but the one that made it. Its outcome per
// device is logged without the description or the token.
type Pusher struct {
	Devices Devices
	// Tasks is where the task is read before anything is sent, so that what is sent holds then
	// (AsItIs); nil sends the event as it came.
	Tasks Tasks
	// Installations is asked just before each send whether the device is still where it was
	// read, so that one signed out or signed in to another account meanwhile gets nothing. It
	// narrows the window to the send itself and cannot close it. nil sends without asking.
	Installations Installations
	// Senders is the push service for each platform; a platform without one, in an environment
	// without its key or Firebase project, is skipped, and that is logged.
	Senders map[device.Platform]Sender
	// Parallel bounds how many devices are sent to at once; DefaultParallel when zero.
	Parallel int
}

// outcome is how sending to one device went.
type outcome int

const (
	sent outcome = iota
	skipped
	gone
	failed
)

// Push sends e to its owner's devices, but for the one of e.ExceptSession, in parallel up to the
// bound, and forgets each whose token is gone. It reads the task first and sends e as it holds
// then (AsItIs), or nothing when it no longer does. It fails, for Lambda to invoke it again, only when
// a retry can send nothing twice: when the task or the devices could not be read, or when sending failed for
// some and reached none. A failure where another device got the push is logged and not tried
// again, since Lambda's retry would send it to every device again, and the one that had it would
// show it twice.
func (p *Pusher) Push(ctx context.Context, e Event) error {
	if p.Tasks != nil {
		t, exists, err := p.Tasks.Task(ctx, e.Owner, e.TaskID)
		if err != nil {
			return fmt.Errorf("read the task: %w", err)
		}
		var skipped string
		if e.Change, skipped = AsItIs(e.Change, t, exists); skipped != "" {
			slog.InfoContext(ctx, "a change no longer holds, and is not pushed", "task", e.TaskID,
				"kind", e.Kind, "reason", skipped)
			return nil
		}
	}
	registered, err := p.Devices.Registrations(ctx, e.Owner)
	if err != nil {
		return fmt.Errorf("read the devices: %w", err)
	}
	var to []device.Registration
	for _, r := range registered {
		if e.ExceptSession == "" || r.Session != e.ExceptSession {
			to = append(to, r)
		}
	}
	parallel := p.Parallel
	if parallel <= 0 {
		parallel = DefaultParallel
	}
	outcomes := make([]outcome, len(to))
	slots := make(chan struct{}, parallel)
	var wg sync.WaitGroup
	for i, r := range to {
		slots <- struct{}{}
		wg.Go(func() {
			defer func() { <-slots }()
			outcomes[i] = p.send(ctx, e, r)
		})
	}
	wg.Wait()
	counts := map[outcome]int{}
	for _, o := range outcomes {
		counts[o]++
	}
	slog.InfoContext(ctx, "a change was pushed", "task", e.TaskID, "kind", e.Kind, "devices", len(to),
		"sent", counts[sent], "skipped", counts[skipped], "gone", counts[gone], "failed", counts[failed])
	if counts[failed] > 0 && counts[sent] == 0 {
		return fmt.Errorf("the push reached none of %d devices it was sent to", counts[failed])
	}
	return nil
}

// send sends e to the device r, and forgets the device when its push service says its token is
// gone.
func (p *Pusher) send(ctx context.Context, e Event, r device.Registration) outcome {
	log := slog.With("task", e.TaskID, "installation", r.InstallationID, "platform", r.Platform)
	sender, ok := p.Senders[r.Platform]
	if !ok {
		log.WarnContext(ctx, "a device was skipped: its push service is not configured")
		return skipped
	}
	if p.Installations != nil {
		still, err := p.Installations.StillRegistered(ctx, e.Owner, r)
		if err != nil {
			log.WarnContext(ctx, "a device was not sent to: its installation could not be read", "error", err)
			return failed
		}
		if !still {
			log.InfoContext(ctx, "a device was skipped: it was signed out or taken over since it was read")
			return skipped
		}
	}
	err := sender.Send(ctx, r.Token, MessageFor(r.Language, e.Change))
	switch {
	case err == nil:
		log.InfoContext(ctx, "a push was sent")
		return sent
	case errors.Is(err, ErrGone):
		log.InfoContext(ctx, "a device's token is gone; it is forgotten", "reason", err.Error())
		if err := p.Devices.Forget(ctx, e.Owner, r); err != nil {
			log.ErrorContext(ctx, "forgetting a device failed", "error", err)
		}
		return gone
	default:
		log.WarnContext(ctx, "a push could not be sent", "error", err)
		return failed
	}
}
