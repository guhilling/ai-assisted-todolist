package auth

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestASignedInAppsSessionKeyIsTakenWithoutReadingTheSessionAgain(t *testing.T) {
	// The key a push leaves out the device of (#277), for a request Identify has let in already:
	// a function of the request alone, with no store to read.
	f := newFakeProvider(t)
	s, _ := serviceFor(f)
	token := startApp(t, s, f.sign(nil)).Token
	want, err := s.AppSessionKey(withBearer(token))
	if err != nil {
		t.Fatal(err)
	}

	if got := CallersAppSessionKey(withBearer(token)); got != want {
		t.Errorf("%q; want %q", got, want)
	}
}

func TestOnlyAnAppSessionTokenNamesAnAppSession(t *testing.T) {
	f := newFakeProvider(t)
	cookie := httptest.NewRequest("PUT", "/api/tasks/1", nil)
	cookie.AddCookie(&http.Cookie{Name: SessionCookie, Value: "website"})

	for name, r := range map[string]*http.Request{
		"no header":         httptest.NewRequest("PUT", "/api/tasks/1", nil),
		"a website session": cookie,
		"an ID token":       withBearer(f.sign(nil)),
	} {
		if got := CallersAppSessionKey(r); got != "" {
			t.Errorf("%s: %q; want none", name, got)
		}
	}
}
