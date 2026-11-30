package device

import (
	"errors"
	"strings"
	"testing"
)

// phone is a device as an iPhone registers it, valid in every field.
func phone() Device {
	return Device{
		InstallationID: "3f2b8c1e-9a4d-4e7f-8b6a-2c5d1e0f9a7b",
		Platform:       IOS,
		Token:          strings.Repeat("a1", 32),
		Language:       German,
	}
}

func TestADeviceAsTheAppsRegisterItPasses(t *testing.T) {
	android := phone()
	android.Platform, android.Language = Android, English
	android.Token = "dQw4w9WgXcQ:APA91bH-x_Yz0123456789"

	for _, d := range []Device{phone(), android} {
		if err := Check(d); err != nil {
			t.Errorf("%+v: %v", d, err)
		}
	}
}

func TestAnInstallationIDIsAUUIDInLowerCase(t *testing.T) {
	for _, id := range []string{
		"",
		"3F2B8C1E-9A4D-4E7F-8B6A-2C5D1E0F9A7B",
		"3f2b8c1e9a4d4e7f8b6a2c5d1e0f9a7b",
		"{3f2b8c1e-9a4d-4e7f-8b6a-2c5d1e0f9a7b}",
		"3f2b8c1e-9a4d-4e7f-8b6a-2c5d1e0f9a7b ",
		"3f2b8c1e-9a4d-4e7f-8b6a-2c5d1e0f9a7g",
		"3f2b8c1e-9a4d-4e7f-8b6a-2c5d1e0f9a7b0",
		"../../META",
	} {
		d := phone()
		d.InstallationID = id
		if err := Check(d); !errors.Is(err, ErrInvalid) {
			t.Errorf("installation id %q: got %v; want it refused", id, err)
		}
	}
}

func TestOnlyIOSAndAndroidAreAPlatform(t *testing.T) {
	for _, p := range []Platform{"", "ios", "WEB", "Android"} {
		d := phone()
		d.Platform = p
		if err := Check(d); !errors.Is(err, ErrInvalid) {
			t.Errorf("platform %q: got %v; want it refused", p, err)
		}
	}
}

func TestOnlyGermanAndEnglishAreALanguage(t *testing.T) {
	for _, l := range []Language{"", "DE", "fr", "de-DE"} {
		d := phone()
		d.Language = l
		if err := Check(d); !errors.Is(err, ErrInvalid) {
			t.Errorf("language %q: got %v; want it refused", l, err)
		}
	}
}

func TestAPushTokenIsOneToMaxTokenLengthOfTheCharactersAPNsAndFCMUse(t *testing.T) {
	longest := phone()
	longest.Token = strings.Repeat("A", MaxTokenLength)
	if err := Check(longest); err != nil {
		t.Errorf("a token of %d characters: %v", MaxTokenLength, err)
	}
	for _, token := range []string{"", strings.Repeat("A", MaxTokenLength+1), "abc def", "abc/def",
		"abc.def", "abc\n", "äbc"} {
		d := phone()
		d.Token = token
		if err := Check(d); !errors.Is(err, ErrInvalid) {
			t.Errorf("token %q: got %v; want it refused", token, err)
		}
	}
}
