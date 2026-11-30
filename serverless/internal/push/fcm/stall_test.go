package fcm

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

// stallingGoogle is a Google whose STS or IAM never answers, until the test ends.
func stallingGoogle(t *testing.T, stalls string) *httptest.Server {
	t.Helper()
	never := make(chan struct{})
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == stalls {
			<-never
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"access_token":"federated","issued_token_type":"urn:ietf:params:oauth:token-type:access_token","token_type":"Bearer","expires_in":3600}`))
	}))
	t.Cleanup(server.Close)
	t.Cleanup(func() { close(never) })
	return server
}

func TestGooglesTokenExchangeIsBoundInTime(t *testing.T) {
	// A Google that does not answer must not hold the push function until Lambda's timeout, at
	// the first token or at any refresh after it.
	for _, stalls := range []string{"/sts/v1/token", "/iam/" + serviceAccount + ":generateAccessToken"} {
		server := stallingGoogle(t, stalls)
		tokens, err := tokenSourceWithin(context.Background(), audience, serviceAccount, awsCredentials{},
			server.URL+"/sts/v1/token", server.URL+"/iam/", 200*time.Millisecond)
		if err != nil {
			t.Fatal(err)
		}
		done := make(chan error, 1)
		go func() {
			_, err := tokens.Token()
			done <- err
		}()

		select {
		case err := <-done:
			if err == nil {
				t.Errorf("%s stalls: a token all the same", stalls)
			}
		case <-time.After(5 * time.Second):
			t.Errorf("%s stalls: still waiting after 5 seconds", stalls)
		}
	}
}
