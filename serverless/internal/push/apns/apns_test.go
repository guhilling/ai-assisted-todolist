package apns

import (
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/x509"
	"encoding/json"
	"encoding/pem"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/go-jose/go-jose/v4"
	"github.com/go-jose/go-jose/v4/jwt"

	"github.com/guhilling/ai-assisted-todolist/serverless/internal/push"
)

const token = "a1b2c3d4e5f6"

// throwawayKey is a P-256 key made for the test, as Apple's .p8 file holds one: PKCS #8 in PEM.
func throwawayKey(t *testing.T) (*ecdsa.PrivateKey, []byte) {
	t.Helper()
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	der, err := x509.MarshalPKCS8PrivateKey(key)
	if err != nil {
		t.Fatal(err)
	}
	return key, pem.EncodeToMemory(&pem.Block{Type: "PRIVATE KEY", Bytes: der})
}

// received is one request APNs got.
type received struct {
	proto  int
	path   string
	header http.Header
	body   []byte
}

// fakeAPNs is APNs over HTTP/2, which records what it gets and answers with status and reason.
type fakeAPNs struct {
	mu       sync.Mutex
	got      []received
	status   int
	reason   string
	server   *httptest.Server
	statuses []int
}

func newFakeAPNs(t *testing.T) *fakeAPNs {
	f := &fakeAPNs{status: http.StatusOK}
	f.server = httptest.NewUnstartedServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		f.mu.Lock()
		f.got = append(f.got, received{r.ProtoMajor, r.URL.Path, r.Header.Clone(), body})
		status, reason := f.status, f.reason
		if len(f.statuses) > 0 {
			status, f.statuses = f.statuses[0], f.statuses[1:]
		}
		f.mu.Unlock()
		if status != http.StatusOK {
			w.WriteHeader(status)
			_ = json.NewEncoder(w).Encode(map[string]string{"reason": reason})
		}
	}))
	f.server.EnableHTTP2 = true
	f.server.StartTLS()
	t.Cleanup(f.server.Close)
	return f
}

// clientFor is a client of f, signing with the key in p8, on the clock now.
func clientFor(t *testing.T, f *fakeAPNs, p8 []byte, now func() time.Time) *Client {
	t.Helper()
	c, err := New(p8, "KEY1234567", "TEAM123456", "de.hilling.taskfest.qa")
	if err != nil {
		t.Fatal(err)
	}
	c.base, c.http, c.now = f.server.URL, f.server.Client(), now
	return c
}

var message = push.Message{Title: "TaskFest", Body: "Done: Buy milk", CollapseID: "task-7", TaskID: "7"}

func TestAPushIsAnAlertForTheEnvironmentsAppOverHTTP2(t *testing.T) {
	f := newFakeAPNs(t)
	_, p8 := throwawayKey(t)
	c := clientFor(t, f, p8, time.Now)

	if err := c.Send(context.Background(), token, message); err != nil {
		t.Fatal(err)
	}

	got := f.got[0]
	if got.proto != 2 || got.path != "/3/device/"+token {
		t.Errorf("HTTP/%d to %s", got.proto, got.path)
	}
	for name, want := range map[string]string{"apns-topic": "de.hilling.taskfest.qa", "apns-push-type": "alert",
		"apns-priority": "10", "apns-collapse-id": "task-7", "content-type": "application/json"} {
		if got.header.Get(name) != want {
			t.Errorf("%s: %q; want %q", name, got.header.Get(name), want)
		}
	}
	var body map[string]any
	if err := json.Unmarshal(got.body, &body); err != nil {
		t.Fatal(err)
	}
	want := `{"aps":{"alert":{"body":"Done: Buy milk","title":"TaskFest"},"sound":"default"},"taskId":"7"}`
	if b, _ := json.Marshal(body); string(b) != want {
		t.Errorf("body %s\nwant %s", b, want)
	}
}

// providerToken is the token a request was authorized with, verified with key.
func providerToken(t *testing.T, r received, key *ecdsa.PrivateKey) (string, jwt.Claims) {
	t.Helper()
	raw, ok := strings.CutPrefix(r.header.Get("authorization"), "bearer ")
	if !ok {
		t.Fatalf("authorization %q", r.header.Get("authorization"))
	}
	parsed, err := jwt.ParseSigned(raw, []jose.SignatureAlgorithm{jose.ES256})
	if err != nil {
		t.Fatal(err)
	}
	var claims jwt.Claims
	if err := parsed.Claims(&key.PublicKey, &claims); err != nil {
		t.Fatalf("not signed with the key: %v", err)
	}
	if parsed.Headers[0].KeyID != "KEY1234567" {
		t.Errorf("kid %q", parsed.Headers[0].KeyID)
	}
	return raw, claims
}

func TestAPushIsAuthorizedByATokenSignedWithTheTeamsKey(t *testing.T) {
	f := newFakeAPNs(t)
	key, p8 := throwawayKey(t)
	at := time.Unix(1_800_000_000, 0)
	c := clientFor(t, f, p8, func() time.Time { return at })

	if err := c.Send(context.Background(), token, message); err != nil {
		t.Fatal(err)
	}

	_, claims := providerToken(t, f.got[0], key)
	if claims.Issuer != "TEAM123456" || claims.IssuedAt == nil || !claims.IssuedAt.Time().Equal(at) {
		t.Errorf("claims %+v", claims)
	}
}

func TestTheProviderTokenIsReusedForUnderAnHour(t *testing.T) {
	// Apple refuses one older than an hour, and one signed anew for every push.
	f := newFakeAPNs(t)
	key, p8 := throwawayKey(t)
	at := time.Unix(1_800_000_000, 0)
	c := clientFor(t, f, p8, func() time.Time { return at })
	send := func() string {
		if err := c.Send(context.Background(), token, message); err != nil {
			t.Fatal(err)
		}
		raw, _ := providerToken(t, f.got[len(f.got)-1], key)
		return raw
	}

	first := send()
	at = at.Add(49 * time.Minute)
	if again := send(); again != first {
		t.Error("signed anew after 49 minutes")
	}
	at = at.Add(2 * time.Minute)
	if later := send(); later == first {
		t.Error("still the first token after 51 minutes")
	}
}

func TestATokenAppleRefusesIsSignedAnew(t *testing.T) {
	f := newFakeAPNs(t)
	key, p8 := throwawayKey(t)
	at := time.Unix(1_800_000_000, 0)
	c := clientFor(t, f, p8, func() time.Time { return at })
	f.statuses, f.reason = []int{http.StatusForbidden}, "ExpiredProviderToken"

	if err := c.Send(context.Background(), token, message); err == nil || errors.Is(err, push.ErrGone) {
		t.Fatalf("%v; want an error that may pass", err)
	}
	at = at.Add(time.Second)
	if err := c.Send(context.Background(), token, message); err != nil {
		t.Fatal(err)
	}

	first, _ := providerToken(t, f.got[0], key)
	if second, _ := providerToken(t, f.got[1], key); second == first {
		t.Error("the refused token was sent again")
	}
}

func TestATokenAppleNoLongerKnowsIsGone(t *testing.T) {
	for _, c := range []struct {
		status int
		reason string
		gone   bool
	}{
		{http.StatusGone, "Unregistered", true},
		{http.StatusBadRequest, "BadDeviceToken", true},
		{http.StatusBadRequest, "BadCollapseId", false},
		{http.StatusTooManyRequests, "TooManyRequests", false},
		{http.StatusServiceUnavailable, "ServiceUnavailable", false},
	} {
		f := newFakeAPNs(t)
		_, p8 := throwawayKey(t)
		f.status, f.reason = c.status, c.reason

		err := clientFor(t, f, p8, time.Now).Send(context.Background(), token, message)

		if err == nil || errors.Is(err, push.ErrGone) != c.gone {
			t.Errorf("%d %s: %v; want gone %v", c.status, c.reason, err, c.gone)
		}
		if err != nil && !strings.Contains(err.Error(), c.reason) {
			t.Errorf("%d %s: %v; want the reason in it, for the log", c.status, c.reason, err)
		}
	}
}

func TestAnErrorNeverCarriesTheToken(t *testing.T) {
	// It is logged, and a token is what reaches the phone.
	f := newFakeAPNs(t)
	_, p8 := throwawayKey(t)
	c := clientFor(t, f, p8, time.Now)
	f.server.Close()

	err := c.Send(context.Background(), token, message)

	if err == nil || strings.Contains(err.Error(), token) {
		t.Errorf("%v", err)
	}
}

func TestAKeyThatIsNoP256KeyIsRefused(t *testing.T) {
	for name, p8 := range map[string][]byte{
		"no PEM":    []byte("not a key"),
		"not PKCS8": pem.EncodeToMemory(&pem.Block{Type: "PRIVATE KEY", Bytes: []byte("junk")}),
	} {
		if _, err := New(p8, "KEY1234567", "TEAM123456", "de.hilling.taskfest"); err == nil {
			t.Errorf("%s: taken", name)
		}
	}
}
