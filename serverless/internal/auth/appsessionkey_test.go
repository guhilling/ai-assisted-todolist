package auth

import (
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestAnAppSessionsKeyIsTheHashItIsStoredUnder(t *testing.T) {
	f := newFakeProvider(t)
	s, store := serviceFor(f)
	token := startApp(t, s, f.sign(nil)).Token

	key, err := s.AppSessionKey(withBearer(token))

	if err != nil {
		t.Fatal(err)
	}
	if _, ok := store.sessions[key]; !ok || key != hash(token) || key == token {
		t.Errorf("key %q is not the stored session's", key)
	}
}

func TestOnlyALiveAppSessionHasAKey(t *testing.T) {
	f := newFakeProvider(t)
	s, _ := serviceFor(f)
	b := newBrowser()
	signIn(t, s, f, b, nil)
	ended := startApp(t, s, f.sign(map[string]any{"jti": "ended"})).Token
	if err := s.EndAppSession(withBearer(ended)); err != nil {
		t.Fatal(err)
	}
	cookie := httptest.NewRequest("PUT", "/api/devices/x", nil)
	cookie.AddCookie(b.cookies[SessionCookie])

	for name, r := range map[string]*http.Request{
		"no header":          httptest.NewRequest("PUT", "/api/devices/x", nil),
		"a website session":  cookie,
		"an ID token":        withBearer(f.sign(nil)),
		"an ended session":   withBearer(ended),
		"a made-up session":  withBearer(AppSessionPrefix + "made-up"),
		"not a bearer token": withBearer("opaque"),
	} {
		if key, err := s.AppSessionKey(r); !errors.Is(err, ErrRefused) || key != "" {
			t.Errorf("%s: got %q, %v; want it refused", name, key, err)
		}
	}
}

func TestAnAppSessionPastItsThirtyDaysHasNoKey(t *testing.T) {
	f := newFakeProvider(t)
	s, _ := serviceFor(f)
	start := time.Unix(time.Now().Unix(), 0)
	s.now = func() time.Time { return start }
	token := startApp(t, s, f.sign(nil)).Token
	s.now = func() time.Time { return start.Add(AppLifetime + time.Second) }

	if _, err := s.AppSessionKey(withBearer(token)); !errors.Is(err, ErrRefused) {
		t.Errorf("got %v; want an ended app session refused", err)
	}
}
