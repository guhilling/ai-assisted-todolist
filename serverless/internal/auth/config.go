// Package auth is sign-in: the providers a deployment offers, the ID tokens the apps send, and the
// website's sign-in through the backend with a session kept in DynamoDB (#549). It follows the
// Quarkus backend (doc/authentication.md) except where Gunnar decided otherwise on #549: the
// session is stored, not carried in an encrypted cookie, and is never renewed with the provider.
//
// It imports no AWS package: the sessions' storage is an interface, which internal/store
// implements.
package auth

import (
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/x509"
	"encoding/pem"
	"fmt"
	"slices"
	"strings"
)

// MainLoginPath is where sign-in with a deployment's main provider starts; every other provider
// starts at MainLoginPath + "/" + its id. The callbacks follow the same pattern.
const (
	MainLoginPath    = "/api/auth/login"
	MainCallbackPath = "/api/auth/callback"
)

// maxProviderIDLength bounds a provider id in a path, as the Quarkus backend does.
const maxProviderIDLength = 64

// Provider is one OpenID Connect provider a deployment offers.
type Provider struct {
	// ID names the provider in paths and in the provider list, such as "google".
	ID string
	// Label is what the sign-in button says.
	Label string
	// Issuer is the provider's issuer URL, exactly as its ID tokens' iss claim spells it.
	Issuer string
	// DiscoveryURL is where the provider's metadata is fetched when that is not Issuer: in the
	// local stacks (#556), Keycloak's issuer is the browser's localhost:8082, which a container
	// cannot reach, as Quarkus's auth-server-url is set apart from it. Empty means Issuer.
	DiscoveryURL string
	// ClientID and ClientSecret are the backend's client at the provider. A provider without a
	// client id and either a secret or a SigningKey is listed but not usable.
	ClientID, ClientSecret string
	// SigningKey, where set, takes the place of ClientSecret: the client secret is then a JWT
	// the backend signs with it for each exchange of a code (signedClientSecret), as Sign in with
	// Apple requires. SigningKeyID names the key in the JWT's header (kid), and SigningTeamID is
	// the JWT's issuer (iss), at Apple the developer team's id.
	SigningKey                  *ecdsa.PrivateKey
	SigningKeyID, SigningTeamID string
	// Scopes are what sign-in asks the provider for; empty means openid email profile. Apple
	// knows no profile scope.
	Scopes []string
	// ResponseMode is how the provider returns the browser to the callback: "" by a redirect
	// with the answer in the query, as every provider can, or ResponseModeFormPost.
	ResponseMode string
	// NoPKCE leaves PKCE out of sign-in with this provider: no challenge in the authorization
	// request, no verifier in the exchange. Off by default; Apple documents no PKCE (#281), and if
	// its token endpoint ever refused the verifier, a setting rather than a release turns it off.
	// The nonce still ties the code to this browser's sign-in.
	NoPKCE bool
	// Audiences are the client ids a bearer ID token may be issued to; empty means ClientID
	// alone. An app with a client of its own (iOS at Google, the app's Cognito client) adds it.
	Audiences []string
	// Main is true for the provider that signs in at MainLoginPath.
	Main bool
	// deferredClientSecret and deferredSigningKey take the place of ClientSecret and SigningKey
	// where the deployment keeps them in Secrets Manager: read when a sign-in first needs them,
	// not at the start (#801). The key's PEM is checked then too, as signingKey says.
	deferredClientSecret Secret
	deferredSigningKey   *deferredKey
}

// A Secret is a setting whose value is read only when a sign-in first needs it (#801), so that a
// cold start does not wait for it: internal/secrets reads one from Secrets Manager and keeps it.
type Secret interface {
	// Value is the setting's value, or why it could not be read.
	Value(ctx context.Context) (string, error)
	// Forget drops a value found broken, so that the next Value reads it afresh.
	Forget()
}

// ResponseModeFormPost is the response mode of a provider that returns the browser by a form it
// POSTs to the callback, as Apple does whenever a scope is asked for.
const ResponseModeFormPost = "form_post"

// defaultScopes are what sign-in asks a provider for unless its configuration says otherwise.
var defaultScopes = []string{"openid", "email", "profile"}

// Usable is whether sign-in with the provider can work: it has a client id and a secret, or a key
// to sign one with.
func (p Provider) Usable() bool {
	return strings.TrimSpace(p.ClientID) != "" &&
		(strings.TrimSpace(p.ClientSecret) != "" || p.SigningKey != nil ||
			p.deferredClientSecret != nil || p.deferredSigningKey != nil)
}

// scopes are what sign-in asks the provider for.
func (p Provider) scopes() []string {
	if len(p.Scopes) > 0 {
		return p.Scopes
	}
	return defaultScopes
}

// formPost is whether the provider returns the browser by a POST rather than a redirect.
func (p Provider) formPost() bool { return p.ResponseMode == ResponseModeFormPost }

// LoginPath is where sign-in with the provider starts.
func (p Provider) LoginPath() string {
	if p.Main {
		return MainLoginPath
	}
	return MainLoginPath + "/" + p.ID
}

// CallbackPath is where the provider sends the browser back to.
func (p Provider) CallbackPath() string {
	if p.Main {
		return MainCallbackPath
	}
	return MainCallbackPath + "/" + p.ID
}

// audiences is who a bearer ID token may have been issued to.
func (p Provider) audiences() []string {
	if len(p.Audiences) > 0 {
		return p.Audiences
	}
	return []string{p.ClientID}
}

// Config is a deployment's sign-in.
type Config struct {
	// Enabled is false where sign-in is switched off: providers are listed but none is usable.
	Enabled bool
	// Providers are those the deployment offers, at most one of them Main.
	Providers []Provider
	// PostLoginRedirect is where the browser goes after signing in or out, "/" by default.
	PostLoginRedirect string
	// PublicOrigin is the site's origin, such as https://taskfest.cloud.hilling.de, for the
	// redirect URI. Empty means the request's own Host, which is right locally; behind
	// CloudFront and API Gateway the Host is API Gateway's, so the deployment sets it.
	PublicOrigin string
	// SecureCookies sets Secure on every cookie: everywhere but plain-HTTP local development.
	SecureCookies bool
}

// LoadConfig reads the sign-in configuration from the environment:
//
//	TASKFEST_AUTH_ENABLED            "true" to switch sign-in on
//	TASKFEST_AUTH_PROVIDERS          the provider ids, comma-separated, the main one first
//	TASKFEST_OIDC_<ID>_LABEL         the button's label
//	TASKFEST_OIDC_<ID>_ISSUER        the issuer URL
//	TASKFEST_OIDC_<ID>_DISCOVERY_URL where its metadata is, when not at the issuer (local stacks)
//	TASKFEST_OIDC_<ID>_CLIENT_ID     the backend's client id
//	TASKFEST_OIDC_<ID>_CLIENT_SECRET its secret
//	TASKFEST_OIDC_<ID>_AUDIENCES     further client ids a bearer token may name, comma-separated
//	TASKFEST_OIDC_<ID>_SCOPES        what sign-in asks for, comma-separated; openid,email,profile
//	TASKFEST_OIDC_<ID>_RESPONSE_MODE "form_post" for a provider that POSTs the browser back
//	TASKFEST_OIDC_<ID>_PKCE          "false" leaves PKCE out with this provider; on otherwise
//	TASKFEST_OIDC_<ID>_SIGNING_KEY_SECRET in place of CLIENT_SECRET: a PEM EC P-256 private key
//	                                 (Apple's .p8) that signs the client secret, with
//	TASKFEST_OIDC_<ID>_SIGNING_KEY_ID     the key's id, and
//	TASKFEST_OIDC_<ID>_SIGNING_TEAM_ID    the signed secret's issuer, Apple's team id
//	TASKFEST_AUTH_POST_LOGIN_REDIRECT_URI, TASKFEST_PUBLIC_ORIGIN, TASKFEST_COOKIE_SECURE
//
// A provider the deployment switched off is simply not in TASKFEST_AUTH_PROVIDERS, so it is not
// listed, as with the Quarkus backend.
func LoadConfig(getenv func(string) string) (Config, error) {
	return LoadConfigDeferring(getenv, func(string) Secret { return nil })
}

// LoadConfigDeferring is LoadConfig where a provider's CLIENT_SECRET or SIGNING_KEY_SECRET may be
// read only when a sign-in first needs it (#801): deferred gives the setting's Secret, or nil where
// its value is in getenv. Everything else is checked now, as LoadConfig checks it; a deferred
// signing key's PEM can only be checked once it is read.
func LoadConfigDeferring(getenv func(string) string, deferred func(string) Secret) (Config, error) {
	c := Config{
		Enabled:           strings.EqualFold(getenv("TASKFEST_AUTH_ENABLED"), "true"),
		PostLoginRedirect: getenv("TASKFEST_AUTH_POST_LOGIN_REDIRECT_URI"),
		PublicOrigin:      strings.TrimSuffix(getenv("TASKFEST_PUBLIC_ORIGIN"), "/"),
		SecureCookies:     !strings.EqualFold(getenv("TASKFEST_COOKIE_SECURE"), "false"),
	}
	if c.PostLoginRedirect == "" {
		c.PostLoginRedirect = "/"
	}
	keys := map[string]string{}
	for i, id := range list(getenv("TASKFEST_AUTH_PROVIDERS")) {
		if len(id) > maxProviderIDLength || strings.ContainsAny(id, "/?#") {
			return Config{}, fmt.Errorf("provider id %q is not usable in a path", id)
		}
		key := "TASKFEST_OIDC_" + strings.ToUpper(strings.ReplaceAll(id, "-", "_")) + "_"
		if other, taken := keys[key]; taken {
			return Config{}, fmt.Errorf("providers %q and %q would both be configured by %s*", other, id, key)
		}
		keys[key] = id
		p := Provider{
			ID: id, Label: getenv(key + "LABEL"), Issuer: getenv(key + "ISSUER"),
			DiscoveryURL: getenv(key + "DISCOVERY_URL"),
			ClientID:     getenv(key + "CLIENT_ID"), ClientSecret: getenv(key + "CLIENT_SECRET"),
			Audiences: list(getenv(key + "AUDIENCES")), Main: i == 0,
			Scopes: list(getenv(key + "SCOPES")), ResponseMode: getenv(key + "RESPONSE_MODE"),
			SigningKeyID: getenv(key + "SIGNING_KEY_ID"), SigningTeamID: getenv(key + "SIGNING_TEAM_ID"),
			deferredClientSecret: deferred(key + "CLIENT_SECRET"),
		}
		if secret := deferred(key + "SIGNING_KEY_SECRET"); secret != nil {
			p.deferredSigningKey = &deferredKey{secret: secret, settings: key}
		}
		switch p.ResponseMode {
		case "", ResponseModeFormPost:
		case "query":
			p.ResponseMode = ""
		default:
			return Config{}, fmt.Errorf("provider %q: %sRESPONSE_MODE is %q; query or %s are known",
				id, key, p.ResponseMode, ResponseModeFormPost)
		}
		switch pkce := getenv(key + "PKCE"); pkce {
		case "", "true":
		case "false":
			p.NoPKCE = true
		default:
			return Config{}, fmt.Errorf("provider %q: %sPKCE is %q; true or false are known", id, key, pkce)
		}
		if len(p.Scopes) > 0 && !slices.Contains(p.Scopes, "openid") {
			// Without it the provider sends no ID token, and every sign-in fails after a good start.
			return Config{}, fmt.Errorf("provider %q: %sSCOPES %v lacks openid", id, key, p.Scopes)
		}
		if err := p.loadSigningKey(getenv(key+"SIGNING_KEY_SECRET"), key); err != nil {
			return Config{}, fmt.Errorf("provider %q: %w", id, err)
		}
		if p.Label == "" {
			p.Label = id
		}
		if p.Issuer == "" {
			return Config{}, fmt.Errorf("provider %q has no issuer (%sISSUER)", id, key)
		}
		if len(p.Audiences) > 0 && !slices.Contains(p.Audiences, p.ClientID) {
			// The website's own client issues ID tokens too: Android's Credential Manager uses it.
			p.Audiences = append([]string{p.ClientID}, p.Audiences...)
		}
		c.Providers = append(c.Providers, p)
	}
	return c, nil
}

// loadSigningKey reads the key a provider signs its client secret with, if it has one: all three
// settings or none, never beside a client secret, and a key that can sign ES256, so that a
// mistake stops the start rather than every sign-in after it. A deferred key (#801) can only be
// checked for the first two now; whether it can sign, when a sign-in reads it (signingKey).
func (p *Provider) loadSigningKey(pemKey, key string) error {
	hasKey := pemKey != "" || p.deferredSigningKey != nil
	if !hasKey && p.SigningKeyID == "" && p.SigningTeamID == "" {
		return nil
	}
	if !hasKey || p.SigningKeyID == "" || p.SigningTeamID == "" {
		return fmt.Errorf("%sSIGNING_KEY_SECRET, _SIGNING_KEY_ID and _SIGNING_TEAM_ID go together", key)
	}
	if p.ClientSecret != "" || p.deferredClientSecret != nil {
		return fmt.Errorf("%sCLIENT_SECRET and %sSIGNING_KEY_SECRET are both set", key, key)
	}
	if pemKey == "" {
		// Deferred: checked when a sign-in first reads it (signingKey).
		return nil
	}
	ec, err := parseSigningKey(pemKey, key)
	if err != nil {
		return err
	}
	p.SigningKey = ec
	return nil
}

// parseSigningKey reads a PEM key that can sign ES256, from the settings starting with key.
func parseSigningKey(pemKey, key string) (*ecdsa.PrivateKey, error) {
	block, _ := pem.Decode([]byte(pemKey))
	if block == nil {
		return nil, fmt.Errorf("%sSIGNING_KEY_SECRET is not a PEM key", key)
	}
	parsed, err := x509.ParsePKCS8PrivateKey(block.Bytes)
	if err != nil {
		return nil, fmt.Errorf("%sSIGNING_KEY_SECRET: %w", key, err)
	}
	ec, ok := parsed.(*ecdsa.PrivateKey)
	if !ok || ec.Curve != elliptic.P256() {
		return nil, fmt.Errorf("%sSIGNING_KEY_SECRET is not an EC P-256 key, which ES256 needs", key)
	}
	return ec, nil
}

func list(s string) []string {
	var out []string
	for _, v := range strings.Split(s, ",") {
		if v = strings.TrimSpace(v); v != "" {
			out = append(out, v)
		}
	}
	return out
}

// provider returns the provider with this id.
func (c Config) provider(id string) (Provider, bool) {
	for _, p := range c.Providers {
		if p.ID == id {
			return p, true
		}
	}
	return Provider{}, false
}

// main returns the deployment's main provider.
func (c Config) main() (Provider, bool) {
	for _, p := range c.Providers {
		if p.Main {
			return p, true
		}
	}
	return Provider{}, false
}

// ListedProvider is one entry of the provider list the signed-out page shows.
type ListedProvider struct {
	ID, Label, Issuer string
	// Available is whether its button can be used; LoginURL is set only then.
	Available bool
	LoginURL  string
}

// List is the provider list, ordered by id as the Quarkus backend orders it.
func (c Config) List() []ListedProvider {
	out := make([]ListedProvider, 0, len(c.Providers))
	for _, p := range c.Providers {
		l := ListedProvider{ID: p.ID, Label: p.Label, Issuer: p.Issuer, Available: c.Enabled && p.Usable()}
		if l.Available {
			l.LoginURL = p.LoginPath()
		}
		out = append(out, l)
	}
	slices.SortFunc(out, func(a, b ListedProvider) int { return strings.Compare(a.ID, b.ID) })
	return out
}
