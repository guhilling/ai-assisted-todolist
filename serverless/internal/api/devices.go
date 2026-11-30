package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"

	"github.com/guhilling/ai-assisted-todolist/serverless/internal/device"
)

// Devices keeps the devices the apps register for push notifications (#277): internal/store's
// Devices, or a test's. A device belongs to the app session it is registered with, named by its
// key; one that has ended is device.ErrNoSession.
type Devices interface {
	Register(ctx context.Context, session string, d device.Device) error
}

// AppSessionKeys finds the app session a request is signed in with, by the key it is stored
// under: internal/auth's Service, or a test's. A request with no live app session is refused with
// an error that wraps auth.ErrRefused.
type AppSessionKeys interface {
	AppSessionKey(r *http.Request) (string, error)
}

// PutApiDevicesInstallationId registers the phone the calling app runs on for push notifications
// (#277), or updates its token or language. Only an app session registers one, since the device
// lasts as long as the session: a provider's ID token or the website's cookie is a 401, as for
// signing the app out. Who is signed in comes first, as on every route, so a deletion left
// half-way is finished before anything is written to the account.
func (s *Server) PutApiDevicesInstallationId(w http.ResponseWriter, r *http.Request, installationID string) {
	if s.Devices == nil || s.AppSessionKeys == nil {
		w.WriteHeader(http.StatusUnauthorized)
		return
	}
	if _, ok := s.Caller(r); !ok {
		w.WriteHeader(http.StatusUnauthorized)
		return
	}
	session, err := s.AppSessionKeys.AppSessionKey(r)
	if err != nil {
		appSessionFailed(w, r, "registering a device", err)
		return
	}
	d, err := readDevice(r.Body, installationID)
	if err != nil {
		slog.InfoContext(r.Context(), "a device registration is refused", "reason", err.Error())
		w.WriteHeader(http.StatusBadRequest)
		return
	}
	switch err := s.Devices.Register(r.Context(), session, d); {
	case errors.Is(err, device.ErrNoSession):
		slog.InfoContext(r.Context(), "a device registration is refused", "reason", err.Error())
		w.WriteHeader(http.StatusUnauthorized)
	case err != nil:
		slog.ErrorContext(r.Context(), "registering a device failed", "error", err)
		w.WriteHeader(http.StatusInternalServerError)
	default:
		w.WriteHeader(http.StatusNoContent)
	}
}

// readDevice reads a registration's body as the device with installationID, and checks it
// (device.Check). The body is read strictly, as the contract's DeviceRegistration allows no other
// property: a key counts only as written ("Platform" is none) and a key the registration does not
// know is refused, where a task's request ignores it as Quarkus did.
func readDevice(body io.Reader, installationID string) (device.Device, error) {
	var fields map[string]json.RawMessage
	if err := json.NewDecoder(body).Decode(&fields); err != nil {
		return device.Device{}, err
	}
	var platform, token, language string
	targets := map[string]*string{"platform": &platform, "token": &token, "language": &language}
	for key, raw := range fields {
		target, known := targets[key]
		if !known {
			return device.Device{}, fmt.Errorf("unknown field %q", key)
		}
		if err := json.Unmarshal(raw, target); err != nil {
			return device.Device{}, fmt.Errorf("field %q: %w", key, err)
		}
	}
	d := device.Device{InstallationID: installationID, Platform: device.Platform(platform), Token: token,
		Language: device.Language(language)}
	return d, device.Check(d)
}
