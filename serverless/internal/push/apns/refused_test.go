package apns

import (
	"context"
	"net/http"
	"net/http/httptest"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func TestARefusalOfAnOlderTokenKeepsTheOneSignedSince(t *testing.T) {
	// A push with the old token is refused after another has already signed and used a new one:
	// the new one is still good, and dropping it would sign a third for nothing.
	_, p8 := throwawayKey(t)
	arrived, release := make(chan struct{}), make(chan struct{})
	var mu sync.Mutex
	var auths []string
	var requests atomic.Int32
	server := httptest.NewUnstartedServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		auths = append(auths, r.Header.Get("authorization"))
		mu.Unlock()
		if requests.Add(1) == 1 {
			close(arrived)
			<-release
			w.WriteHeader(http.StatusForbidden)
			_, _ = w.Write([]byte(`{"reason":"ExpiredProviderToken"}`))
		}
	}))
	server.EnableHTTP2 = true
	server.StartTLS()
	t.Cleanup(server.Close)
	var at atomic.Int64
	at.Store(1_800_000_000)
	c, err := New(p8, "KEY1234567", "TEAM123456", "de.hilling.taskfest.qa")
	if err != nil {
		t.Fatal(err)
	}
	c.base, c.http = server.URL, server.Client()
	c.now = func() time.Time { return time.Unix(at.Load(), 0) }

	// Buffered, and every wait bounded: a first push that fails before it reaches the server, or a
	// held request never let go, fails the test rather than hanging it.
	refused := make(chan error, 1)
	var letGo sync.Once
	free := func() { letGo.Do(func() { close(release) }) }
	t.Cleanup(free)
	go func() { refused <- c.Send(context.Background(), token, message) }()
	select {
	case <-arrived:
	case err := <-refused:
		t.Fatalf("the first push ended before it reached APNs: %v", err)
	case <-time.After(5 * time.Second):
		t.Fatal("the first push never reached APNs")
	}
	at.Add(int64((51 * time.Minute).Seconds()))
	if err := c.Send(context.Background(), token, message); err != nil {
		t.Fatal(err)
	}
	free()
	select {
	case err := <-refused:
		if err == nil {
			t.Fatal("the first push was not refused")
		}
	case <-time.After(5 * time.Second):
		t.Fatal("the first push never came back")
	}
	if err := c.Send(context.Background(), token, message); err != nil {
		t.Fatal(err)
	}

	mu.Lock()
	defer mu.Unlock()
	if len(auths) != 3 || auths[0] == auths[1] || auths[2] != auths[1] {
		t.Errorf("tokens old %v, new %v, then %v; want the new one kept", auths[0] != "", auths[1] == auths[0],
			auths[2] == auths[1])
	}
}
