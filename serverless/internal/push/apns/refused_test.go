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

	refused := make(chan error)
	go func() { refused <- c.Send(context.Background(), token, message) }()
	<-arrived
	at.Add(int64((51 * time.Minute).Seconds()))
	if err := c.Send(context.Background(), token, message); err != nil {
		t.Fatal(err)
	}
	close(release)
	if err := <-refused; err == nil {
		t.Fatal("the first push was not refused")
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
