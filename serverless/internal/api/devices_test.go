package api

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"testing"

	"github.com/guhilling/ai-assisted-todolist/serverless/internal/auth"
	"github.com/guhilling/ai-assisted-todolist/serverless/internal/device"
)

// installation is an installation id as the app generates it.
const installation = "3f2b8c1e-9a4d-4e7f-8b6a-2c5d1e0f9a7b"

// deviceJSON is a registration as an iPhone sends it.
const deviceJSON = `{"platform": "IOS", "token": "9f2c4a7e1b3d", "language": "de"}`

// fakeSessionKeys answers every request with one app session's key, or with err.
type fakeSessionKeys struct {
	key string
	err error
}

func (f *fakeSessionKeys) AppSessionKey(*http.Request) (string, error) { return f.key, f.err }

// fakeDevices records what is registered, with which session, and answers err.
type fakeDevices struct {
	session    string
	registered []device.Device
	err        error
}

func (f *fakeDevices) Register(_ context.Context, session string, d device.Device) error {
	if f.err != nil {
		return f.err
	}
	f.session = session
	f.registered = append(f.registered, d)
	return nil
}

// deviceServer is a server whose caller is signed in with the app session "session-key".
func deviceServer(devices *fakeDevices) *Server {
	return &Server{Caller: signedIn, AppSessionKeys: &fakeSessionKeys{key: "session-key"}, Devices: devices}
}

func TestAnAppRegistersItsDeviceWithItsSession(t *testing.T) {
	c := loadContract(t)
	devices := &fakeDevices{}

	rec := send(deviceServer(devices), "PUT", "/api/devices/"+installation, deviceJSON)

	if rec.Code != http.StatusNoContent {
		t.Fatalf("got %d", rec.Code)
	}
	c.checkResponse(t, "PUT", "/api/devices/{installationId}", rec.Code, rec.Body.Bytes())
	want := device.Device{InstallationID: installation, Platform: device.IOS, Token: "9f2c4a7e1b3d", Language: device.German}
	if devices.session != "session-key" || len(devices.registered) != 1 || devices.registered[0] != want {
		t.Errorf("registered %+v with %q", devices.registered, devices.session)
	}
}

func TestOnlyAnAppSessionRegistersADevice(t *testing.T) {
	c := loadContract(t)
	refused := fmt.Errorf("%w: no app session token", auth.ErrRefused)
	for name, s := range map[string]*Server{
		"nobody signed in": {Caller: nobody, AppSessionKeys: &fakeSessionKeys{key: "k"}, Devices: &fakeDevices{}},
		"an ID token or a website session": {Caller: signedIn, AppSessionKeys: &fakeSessionKeys{err: refused},
			Devices: &fakeDevices{}},
		"no devices where they are kept": {Caller: signedIn},
	} {
		rec := send(s, "PUT", "/api/devices/"+installation, deviceJSON)

		if rec.Code != http.StatusUnauthorized {
			t.Errorf("%s: got %d; want 401", name, rec.Code)
		}
		c.checkResponse(t, "PUT", "/api/devices/{installationId}", rec.Code, rec.Body.Bytes())
		if devices, ok := s.Devices.(*fakeDevices); ok && len(devices.registered) != 0 {
			t.Errorf("%s: registered %+v", name, devices.registered)
		}
	}
}

func TestAnInvalidRegistrationIs400(t *testing.T) {
	c := loadContract(t)
	for name, req := range map[string]struct{ id, body string }{
		"an id in capitals":   {"3F2B8C1E-9A4D-4E7F-8B6A-2C5D1E0F9A7B", deviceJSON},
		"an id that is none":  {"phone", deviceJSON},
		"an unknown platform": {installation, `{"platform": "WEB", "token": "a1", "language": "de"}`},
		"an unknown language": {installation, `{"platform": "IOS", "token": "a1", "language": "fr"}`},
		"no token":            {installation, `{"platform": "IOS", "language": "de"}`},
		"a token with spaces": {installation, `{"platform": "IOS", "token": "a 1", "language": "de"}`},
		"a key in capitals":   {installation, `{"Platform": "IOS", "token": "a1", "language": "de"}`},
		"a key it lacks":      {installation, `{"platform": "IOS", "token": "a1", "language": "de", "model": "x"}`},
		"a token as a number": {installation, `{"platform": "IOS", "token": 1, "language": "de"}`},
		"no JSON":             {installation, `platform=IOS`},
	} {
		devices := &fakeDevices{}

		rec := send(deviceServer(devices), "PUT", "/api/devices/"+req.id, req.body)

		if rec.Code != http.StatusBadRequest || len(devices.registered) != 0 {
			t.Errorf("%s: got %d, registered %+v; want a 400 and nothing registered", name, rec.Code, devices.registered)
			continue
		}
		c.checkResponse(t, "PUT", "/api/devices/{installationId}", rec.Code, rec.Body.Bytes())
	}
}

func TestASessionThatEndedMeanwhileIs401AndAFailureIs500(t *testing.T) {
	for err, want := range map[error]int{
		device.ErrNoSession:      http.StatusUnauthorized,
		errors.New("table gone"): http.StatusInternalServerError,
	} {
		rec := send(deviceServer(&fakeDevices{err: err}), "PUT", "/api/devices/"+installation, deviceJSON)

		if rec.Code != want || rec.Body.Len() != 0 {
			t.Errorf("%v: got %d %q; want an empty %d", err, rec.Code, rec.Body.String(), want)
		}
	}
}

func TestARegistrationWithAnythingAfterItsObjectIs400(t *testing.T) {
	for _, body := range []string{deviceJSON + ` {"platform": "ANDROID"}`, deviceJSON + `garbage`, deviceJSON + `,`} {
		devices := &fakeDevices{}

		rec := send(deviceServer(devices), "PUT", "/api/devices/"+installation, body)

		if rec.Code != http.StatusBadRequest || len(devices.registered) != 0 {
			t.Errorf("%q: got %d, registered %+v; want a 400 and nothing registered", body, rec.Code, devices.registered)
		}
	}
}
