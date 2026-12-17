package auth

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/go-jose/go-jose/v4"
	"github.com/go-jose/go-jose/v4/jwt"

	"github.com/guhilling/ai-assisted-todolist/serverless/internal/identity"
)

// kept is a Secret with a fixed answer that counts how often it was asked.
type kept struct {
	value string
	err   error
	asked int
}

func (k *kept) Value(context.Context) (string, error) {
	k.asked++
	return k.value, k.err
}

func (k *kept) Forget() {}

// deferring hands out the given Secrets by setting, and nil for every other setting.
func deferring(secrets map[string]*kept) func(string) Secret {
	return func(setting string) Secret {
		if s, ok := secrets[setting]; ok {
			return s
		}
		return nil
	}
}

// googleWithoutSecret is a website provider whose client secret is not among the settings.
func googleWithoutSecret() map[string]string {
	return map[string]string{
		"TASKFEST_AUTH_ENABLED":          "true",
		"TASKFEST_AUTH_PROVIDERS":        "google",
		"TASKFEST_OIDC_GOOGLE_ISSUER":    "https://accounts.google.com",
		"TASKFEST_OIDC_GOOGLE_CLIENT_ID": "web",
	}
}

// A client secret kept in Secrets Manager is read when a sign-in first needs it (#801), not when
// the configuration is loaded at a cold start; the provider is usable all the same.
func TestADeferredClientSecretIsReadWhenASignInNeedsIt(t *testing.T) {
	secret := &kept{value: "g-secret"}

	c, err := LoadConfigDeferring(env(googleWithoutSecret()),
		deferring(map[string]*kept{"TASKFEST_OIDC_GOOGLE_CLIENT_SECRET": secret}))

	if err != nil {
		t.Fatal(err)
	}
	if secret.asked != 0 {
		t.Errorf("read %d times while loading, want none", secret.asked)
	}
	p := c.Providers[0]
	if !p.Usable() {
		t.Error("a deferred client secret is a client secret: the provider must be usable")
	}
	got, err := p.clientSecret(context.Background(), time.Now())
	if err != nil || got != "g-secret" {
		t.Errorf("client secret %q, err %v", got, err)
	}
}

// A secret that cannot be read fails the sign-in that needs it, with the reason.
func TestADeferredClientSecretThatCannotBeReadFailsTheSignIn(t *testing.T) {
	secret := &kept{err: errors.New("Secrets Manager did not answer")}
	c, err := LoadConfigDeferring(env(googleWithoutSecret()),
		deferring(map[string]*kept{"TASKFEST_OIDC_GOOGLE_CLIENT_SECRET": secret}))
	if err != nil {
		t.Fatal(err)
	}

	_, err = c.Providers[0].clientSecret(context.Background(), time.Now())

	if err == nil || !strings.Contains(err.Error(), "did not answer") {
		t.Errorf("err %v", err)
	}
}

// appleWithoutKey is signing's provider with its signing key not among the settings.
func appleWithoutKey(t *testing.T) map[string]string {
	settings := signing(t, p256(t))
	delete(settings, "TASKFEST_OIDC_APPLE_WEB_SIGNING_KEY_SECRET")
	return settings
}

// Apple's signing key kept in Secrets Manager is read when a sign-in first needs it, and signs the
// client secret as a key among the settings does.
func TestADeferredSigningKeySignsWhenASignInNeedsIt(t *testing.T) {
	key := p256(t)
	secret := &kept{value: pemOf(t, key)}

	c, err := LoadConfigDeferring(env(appleWithoutKey(t)),
		deferring(map[string]*kept{"TASKFEST_OIDC_APPLE_WEB_SIGNING_KEY_SECRET": secret}))

	if err != nil {
		t.Fatal(err)
	}
	if secret.asked != 0 {
		t.Errorf("read %d times while loading, want none", secret.asked)
	}
	p := c.Providers[1]
	if !p.Usable() {
		t.Error("a deferred signing key is a client secret: the provider must be usable")
	}
	raw, err := p.clientSecret(context.Background(), time.Now())
	if err != nil {
		t.Fatal(err)
	}
	signed, err := jwt.ParseSigned(raw, []jose.SignatureAlgorithm{jose.ES256})
	if err != nil {
		t.Fatal(err)
	}
	var claims jwt.Claims
	if err := signed.Claims(&key.PublicKey, &claims); err != nil {
		t.Fatalf("not signed with the deferred key: %v", err)
	}
	if claims.Issuer != "TEAM123456" || claims.Subject != "services-id" {
		t.Errorf("claims %+v", claims)
	}
}

// What can be checked without the key still stops the start: its id and team go with it, and it
// never stands beside a client secret.
func TestADeferredSigningKeyIsStillCheckedForWhatComesWithIt(t *testing.T) {
	withoutID := appleWithoutKey(t)
	delete(withoutID, "TASKFEST_OIDC_APPLE_WEB_SIGNING_KEY_ID")
	besideSecret := appleWithoutKey(t)
	besideSecret["TASKFEST_OIDC_APPLE_WEB_CLIENT_SECRET"] = "plain"
	key := deferring(map[string]*kept{"TASKFEST_OIDC_APPLE_WEB_SIGNING_KEY_SECRET": {value: "unread"}})

	for name, settings := range map[string]map[string]string{
		"without its id": withoutID, "beside a client secret": besideSecret,
	} {
		if _, err := LoadConfigDeferring(env(settings), key); err == nil {
			t.Errorf("%s: no error", name)
		}
	}
}

// A key that cannot sign can only be found once it is read: then the sign-in fails, saying so.
func TestADeferredSigningKeyThatCannotSignFailsTheSignIn(t *testing.T) {
	c, err := LoadConfigDeferring(env(appleWithoutKey(t)),
		deferring(map[string]*kept{"TASKFEST_OIDC_APPLE_WEB_SIGNING_KEY_SECRET": {value: "not a key"}}))
	if err != nil {
		t.Fatal(err)
	}

	_, err = c.Providers[1].clientSecret(context.Background(), time.Now())

	if err == nil || !strings.Contains(err.Error(), "PEM") {
		t.Errorf("err %v", err)
	}
}

// serviceWithDeferredSecret is serviceFor's main provider with its client secret deferred.
func serviceWithDeferredSecret(f *fakeProvider, secret Secret) *Service {
	return New(Config{Enabled: true, PostLoginRedirect: "/", Providers: []Provider{{ID: "main",
		Label: "Main", Issuer: f.issuer(), ClientID: "web-client", Main: true,
		deferredClientSecret: secret}}}, newMemStore(), &noAvatars{})
}

// The whole sign-in, with the secret read when the code is exchanged and sent as any other.
func TestASignInExchangesItsCodeWithTheDeferredSecret(t *testing.T) {
	f := newFakeProvider(t)
	secret := &kept{value: "web-secret"}
	s := serviceWithDeferredSecret(f, secret)
	b := newBrowser()

	res := signIn(t, s, f, b, nil)

	if res.StatusCode != http.StatusSeeOther || b.cookies[SessionCookie] == nil {
		t.Fatalf("callback answered %d, cookies %v", res.StatusCode, b.cookies)
	}
	// Asked at the start and at the exchange: internal/secrets keeps the value, kept does not.
	if secret.asked == 0 {
		t.Error("the secret was never read")
	}
}

// A secret that cannot be read stops the sign-in where it starts, as a provider that cannot be
// reached does: 502, and no sign-in begun.
func TestASignInWhoseSecretCannotBeReadDoesNotStart(t *testing.T) {
	f := newFakeProvider(t)
	s := serviceWithDeferredSecret(f, &kept{err: errors.New("Secrets Manager did not answer")})
	b := newBrowser()

	res := b.do(func(w http.ResponseWriter, r *http.Request) { s.Login(w, r, "") },
		b.request("GET", MainLoginPath))

	if res.StatusCode != http.StatusBadGateway {
		t.Errorf("login answered %d, want 502", res.StatusCode)
	}
	if _, begun := b.cookies[SignInCookie]; begun {
		t.Error("a sign-in was begun")
	}
}

// The key is read and parsed once: every Apple sign-in and revocation after the first signs with
// the key kept.
func TestADeferredSigningKeyIsReadOnce(t *testing.T) {
	secret := &kept{value: pemOf(t, p256(t))}
	c, err := LoadConfigDeferring(env(appleWithoutKey(t)),
		deferring(map[string]*kept{"TASKFEST_OIDC_APPLE_WEB_SIGNING_KEY_SECRET": secret}))
	if err != nil {
		t.Fatal(err)
	}

	for range 3 {
		if _, err := c.Providers[1].clientSecret(context.Background(), time.Now()); err != nil {
			t.Fatal(err)
		}
	}

	if secret.asked != 1 {
		t.Errorf("read %d times, want 1", secret.asked)
	}
}

// appleServiceDeferring is appleService with Apple's signing key deferred to the Secret secret
// gives for its fake Apple.
func appleServiceDeferring(t *testing.T, secret func(*fakeApple) Secret) (*Service, *fakeApple,
	*http.Request) {
	t.Helper()
	apple := newFakeApple(t)
	p := apple.provider()
	p.SigningKey = nil
	p.deferredSigningKey = &deferredKey{secret: secret(apple), settings: "TASKFEST_OIDC_APPLE_"}
	s, store := serviceFor(newFakeProvider(t), p)
	now := time.Now()
	token := AppSessionPrefix + "apple-session"
	err := store.PutSession(context.Background(), hash(token), Session{
		Identity: identity.Identity{Email: "person@example.com", Provider: "apple", Subject: "apple-subject"},
		Created:  now, LastSeen: now, App: true,
	}, now.Add(AppLifetime))
	if err != nil {
		t.Fatal(err)
	}
	r := httptest.NewRequest("DELETE", "/api/account", nil)
	r.Header.Set("Authorization", "Bearer "+token)
	return s, apple, r
}

// With the key readable, the deferred key revokes as one among the settings does.
func TestAnAppDeletionRevokesWithTheDeferredKey(t *testing.T) {
	s, apple, r := appleServiceDeferring(t, func(a *fakeApple) Secret { return &kept{value: pemOf(t, a.key)} })
	apple.codes["code-1"] = appleCode{client: "bundle-id", subject: "apple-subject"}

	revocation, err := s.RevocationForDeletion(r, "code-1")
	if err != nil || revocation == nil {
		t.Fatalf("revocation %v, err %v; want one", revocation != nil, err)
	}
	if err := revocation(context.Background()); err != nil {
		t.Fatal(err)
	}
	if len(apple.revoked) != 1 {
		t.Errorf("revoked %v; want the refresh token", apple.revoked)
	}
}

// answering is a Secret that answers values one read after another, and counts Forget.
type answering struct {
	values  []string
	forgets int
}

func (a *answering) Value(context.Context) (string, error) {
	v := a.values[0]
	a.values = a.values[1:]
	return v, nil
}

func (a *answering) Forget() { a.forgets++ }

// A key that was read but cannot sign is forgotten, so that once it is put right in Secrets
// Manager the next sign-in reads it afresh rather than the broken text (CodeRabbit on #805).
func TestADeferredKeyThatCannotSignIsForgotten(t *testing.T) {
	secret := &answering{values: []string{"not a key", pemOf(t, p256(t))}}
	c, err := LoadConfigDeferring(env(appleWithoutKey(t)), func(setting string) Secret {
		if setting == "TASKFEST_OIDC_APPLE_WEB_SIGNING_KEY_SECRET" {
			return secret
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	p := c.Providers[1]

	if _, err := p.clientSecret(context.Background(), time.Now()); err == nil {
		t.Fatal("a key that cannot sign signed")
	}
	if secret.forgets != 1 {
		t.Errorf("forgotten %d times, want 1", secret.forgets)
	}
	if _, err := p.clientSecret(context.Background(), time.Now()); err != nil {
		t.Errorf("the key put right does not sign: %v", err)
	}
}
