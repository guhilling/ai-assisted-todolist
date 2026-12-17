package auth

import (
	"context"
	"crypto/ecdsa"
	"fmt"
	"sync"
	"time"

	"github.com/go-jose/go-jose/v4"
	"github.com/go-jose/go-jose/v4/jwt"
)

// signedSecretLifetime is how long a signed client secret lasts. Apple allows six months, but
// one is signed for each exchange of a code, so it need only outlast that one request: a secret
// that leaked from a log would be worthless minutes later, and there is nothing to rotate.
const signedSecretLifetime = 5 * time.Minute

// clientSecret is what the backend sends the provider's token endpoint as its client secret:
// the configured one, or, for a provider with a signing key, a JWT signed now. A deferred secret
// or key is read here, the first time a sign-in needs it (#801).
func (p Provider) clientSecret(ctx context.Context, now time.Time) (string, error) {
	key, err := p.signingKey(ctx)
	if err != nil {
		return "", err
	}
	if key != nil {
		return p.signedClientSecret(key, now)
	}
	if p.deferredClientSecret != nil {
		return p.deferredClientSecret.Value(ctx)
	}
	return p.ClientSecret, nil
}

// signingKey is the key the provider signs its client secret with: SigningKey, or the deferred
// key, read and checked as LoadConfig checks one among the settings. Nil for a provider without.
func (p Provider) signingKey(ctx context.Context) (*ecdsa.PrivateKey, error) {
	if p.deferredSigningKey == nil {
		return p.SigningKey, nil
	}
	return p.deferredSigningKey.get(ctx)
}

// deferredKey is a signing key kept in Secrets Manager (#801): read and parsed when a sign-in first
// needs it, then kept. One that cannot be read or parsed is read again the next time. A pointer,
// so that the copies of a Provider share what was read.
type deferredKey struct {
	secret Secret
	// settings is TASKFEST_OIDC_<ID>_, the start of the provider's settings, for messages.
	settings string
	mu       sync.Mutex
	key      *ecdsa.PrivateKey
}

// get is the key, read and parsed the first time.
func (d *deferredKey) get(ctx context.Context) (*ecdsa.PrivateKey, error) {
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.key != nil {
		return d.key, nil
	}
	pemKey, err := d.secret.Value(ctx)
	if err != nil {
		return nil, err
	}
	key, err := parseSigningKey(pemKey, d.settings)
	if err != nil {
		// Read afresh next time: put right in Secrets Manager, it then signs without a new start.
		d.secret.Forget()
		return nil, err
	}
	d.key = key
	return key, nil
}

// signedClientSecret is the client secret Sign in with Apple requires
// (https://developer.apple.com/documentation/accountorganizationaldatasharing/creating-a-client-secret):
// a JWT signed ES256 with the team's key, naming the key in its header (kid), issued by the team
// (iss), about the client (sub), for the provider (aud, its issuer URL, https://appleid.apple.com
// at Apple), and expiring at most six months after it was issued.
func (p Provider) signedClientSecret(key *ecdsa.PrivateKey, now time.Time) (string, error) {
	signer, err := jose.NewSigner(jose.SigningKey{Algorithm: jose.ES256, Key: key},
		(&jose.SignerOptions{}).WithHeader(jose.HeaderKey("kid"), p.SigningKeyID))
	if err != nil {
		return "", fmt.Errorf("sign the client secret: %w", err)
	}
	raw, err := jwt.Signed(signer).Claims(jwt.Claims{
		Issuer: p.SigningTeamID, Subject: p.ClientID, Audience: jwt.Audience{p.Issuer},
		IssuedAt: jwt.NewNumericDate(now), Expiry: jwt.NewNumericDate(now.Add(signedSecretLifetime)),
	}).Serialize()
	if err != nil {
		return "", fmt.Errorf("sign the client secret: %w", err)
	}
	return raw, nil
}
