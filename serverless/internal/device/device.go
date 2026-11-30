// Package device is the device push notifications go to (#277): one installation of the TaskFest
// app on a phone, which belongs to a user and lasts as long as the app session that registered
// it. It holds the rules a device is checked by, in plain Go; internal/store keeps devices and
// ties each to its session, internal/api registers them.
package device

import (
	"errors"
	"fmt"
	"regexp"
)

// Platform is which push service reaches a device: APNs for an iPhone, FCM for Android.
type Platform string

// The platforms a device can be on, as the contract spells them.
const (
	IOS     Platform = "IOS"
	Android Platform = "ANDROID"
)

// Language is the language a device's push notifications are written in, the app's own.
type Language string

// The languages the app speaks, as the contract spells them.
const (
	German  Language = "de"
	English Language = "en"
)

// MaxTokenLength is the longest push token taken. An APNs device token is 64 hex characters today
// and an FCM registration token about 160; neither service promises a length, so the bound is
// generous, and only there to keep a request from storing anything it likes.
const MaxTokenLength = 4096

// Device is one installation of the app, as it registers itself: the id it generated once and
// keeps, which push service reaches it, its push token there, and its language.
type Device struct {
	InstallationID string
	Platform       Platform
	Token          string
	Language       Language
}

// ErrInvalid is what Check refuses a device with.
var ErrInvalid = errors.New("not a device")

// ErrNoSession says that the app session a device was to be registered with has ended, or never
// was: a device exists only for as long as its session.
var ErrNoSession = errors.New("no app session to register the device with")

// installationID is a UUID in lower case with its hyphens, as the contract's pattern has it. Any
// version: the app picks one at random, and the backend only needs it to be one.
var installationID = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`)

// token is the characters APNs (hex) and FCM (base64url, with a colon) write a push token in, as
// the contract's pattern has them.
var token = regexp.MustCompile(`^[A-Za-z0-9:_-]+$`)

// Check says whether d is a device the backend registers, and wraps ErrInvalid with why not: an
// installation id that is a lower-case UUID, a known platform and language, and a push token of
// one to MaxTokenLength characters that APNs and FCM tokens are written in.
func Check(d Device) error {
	switch {
	case !installationID.MatchString(d.InstallationID):
		return fmt.Errorf("%w: the installation id is no UUID in lower case", ErrInvalid)
	case d.Platform != IOS && d.Platform != Android:
		return fmt.Errorf("%w: unknown platform %q", ErrInvalid, d.Platform)
	case d.Language != German && d.Language != English:
		return fmt.Errorf("%w: unknown language %q", ErrInvalid, d.Language)
	case len(d.Token) > MaxTokenLength || !token.MatchString(d.Token):
		return fmt.Errorf("%w: the push token", ErrInvalid)
	}
	return nil
}

// Registration is a device with the key of the app session it was registered by and lasts as
// long as: what a push reads, so as to leave out the device of the session that made the change.
type Registration struct {
	Device
	Session string
}
