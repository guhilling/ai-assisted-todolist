// Package apns sends a push to an iPhone through Apple's push service, APNs (#277), as
// push.Sender: one HTTP/2 request per device, authorized by a token the backend signs with the
// environment's APNs key (a .p8 file, limited to the environment's app). Production only: every
// build that gets a push, TestFlight's and the App Store's, is a production one.
package apns

import (
	"bytes"
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/x509"
	"encoding/json"
	"encoding/pem"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"sync"
	"time"

	"github.com/go-jose/go-jose/v4"
	"github.com/go-jose/go-jose/v4/jwt"

	"github.com/guhilling/ai-assisted-todolist/serverless/internal/push"
)

// production is APNs' production host.
const production = "https://api.push.apple.com"

// tokenReuse is how long a provider token is used for. Apple refuses one older than an hour, and
// throttles a sender that signs a new one more often than every 20 minutes.
const tokenReuse = 50 * time.Minute

// Client sends pushes to the devices of one app, its topic, with one team's key.
type Client struct {
	base, topic, keyID, teamID string
	key                        *ecdsa.PrivateKey
	http                       *http.Client
	now                        func() time.Time

	mu     sync.Mutex
	token  string
	signed time.Time
}

// New returns the client for the app topic, its bundle id, signing with p8, the APNs key Apple
// gave as a PEM file, which Apple names keyID and which belongs to the team teamID.
func New(p8 []byte, keyID, teamID, topic string) (*Client, error) {
	block, _ := pem.Decode(p8)
	if block == nil {
		return nil, errors.New("the APNs key is no PEM")
	}
	parsed, err := x509.ParsePKCS8PrivateKey(block.Bytes)
	if err != nil {
		return nil, fmt.Errorf("the APNs key: %w", err)
	}
	key, ok := parsed.(*ecdsa.PrivateKey)
	if !ok || key.Curve != elliptic.P256() {
		return nil, errors.New("the APNs key is no P-256 key")
	}
	return &Client{base: production, topic: topic, keyID: keyID, teamID: teamID, key: key,
		http: &http.Client{Timeout: 10 * time.Second}, now: time.Now}, nil
}

// payload is a push as APNs takes it: the alert with its sound, and the task's id beside it.
type payload struct {
	APS struct {
		Alert struct {
			Title string `json:"title"`
			Body  string `json:"body"`
		} `json:"alert"`
		Sound string `json:"sound"`
	} `json:"aps"`
	TaskID string `json:"taskId"`
}

// Send sends m to the device with token, as a visible alert of the highest priority that replaces
// one still showing with the same collapse id. A token APNs no longer knows, 410 or BadDeviceToken,
// is push.ErrGone; no error carries the token, since errors are logged.
func (c *Client) Send(ctx context.Context, token string, m push.Message) error {
	var p payload
	p.APS.Alert.Title, p.APS.Alert.Body, p.APS.Sound, p.TaskID = m.Title, m.Body, "default", m.TaskID
	body, err := json.Marshal(p)
	if err != nil {
		return err
	}
	auth, err := c.providerToken()
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.base+"/3/device/"+url.PathEscape(token),
		bytes.NewReader(body))
	if err != nil {
		return errors.New("APNs: the request does not form")
	}
	req.Header.Set("authorization", "bearer "+auth)
	req.Header.Set("apns-topic", c.topic)
	req.Header.Set("apns-push-type", "alert")
	req.Header.Set("apns-priority", "10")
	req.Header.Set("apns-collapse-id", m.CollapseID)
	req.Header.Set("content-type", "application/json")
	resp, err := c.http.Do(req)
	if err != nil {
		// url.Error names the URL, and the URL the token.
		var u *url.Error
		if errors.As(err, &u) {
			err = u.Err
		}
		return fmt.Errorf("APNs: %w", err)
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode == http.StatusOK {
		return nil
	}
	var answer struct {
		Reason string `json:"reason"`
	}
	_ = json.NewDecoder(io.LimitReader(resp.Body, 4096)).Decode(&answer)
	switch {
	case resp.StatusCode == http.StatusGone,
		resp.StatusCode == http.StatusBadRequest && answer.Reason == "BadDeviceToken":
		return fmt.Errorf("APNs answered %d %s: %w", resp.StatusCode, answer.Reason, push.ErrGone)
	case resp.StatusCode == http.StatusForbidden:
		// ExpiredProviderToken or InvalidProviderToken: the next push signs a new one, unless one
		// was signed since this push took the one refused.
		c.mu.Lock()
		if c.token == auth {
			c.token = ""
		}
		c.mu.Unlock()
	}
	return fmt.Errorf("APNs answered %d %s", resp.StatusCode, answer.Reason)
}

// providerToken is the token APNs authorizes a push by, a JWT signed ES256 with the team's key,
// naming the key (kid), issued by the team (iss) at its time (iat): the one signed last, while it
// is younger than tokenReuse, else one signed now.
func (c *Client) providerToken() (string, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	now := c.now()
	if c.token != "" && now.Sub(c.signed) < tokenReuse {
		return c.token, nil
	}
	signer, err := jose.NewSigner(jose.SigningKey{Algorithm: jose.ES256, Key: c.key},
		(&jose.SignerOptions{}).WithHeader(jose.HeaderKey("kid"), c.keyID))
	if err != nil {
		return "", fmt.Errorf("sign the APNs token: %w", err)
	}
	raw, err := jwt.Signed(signer).Claims(jwt.Claims{Issuer: c.teamID, IssuedAt: jwt.NewNumericDate(now)}).Serialize()
	if err != nil {
		return "", fmt.Errorf("sign the APNs token: %w", err)
	}
	c.token, c.signed = raw, now
	return raw, nil
}
