package main

import (
	"slices"
	"sync"

	"github.com/guhilling/ai-assisted-todolist/serverless/internal/auth"
	"github.com/guhilling/ai-assisted-todolist/serverless/internal/secrets"
)

// claimed hands deferred's secrets to sign-in by setting (#801), and keeps track of those asked
// for: unasked names, as X_SECRET_ARN, each one sign-in never asked for, which nothing would read.
// Before, the start read every secret into the settings; now one that sign-in does not know would
// be ignored without a word, so the start fails on it.
func claimed(deferred map[string]*secrets.Secret) (
	lookup func(string) auth.Secret, unasked func() []string) {
	var mu sync.Mutex
	asked := map[string]bool{}
	lookup = func(setting string) auth.Secret {
		s, ok := deferred[setting]
		if !ok {
			// A nil *secrets.Secret would make a non-nil auth.Secret.
			return nil
		}
		mu.Lock()
		defer mu.Unlock()
		asked[setting] = true
		return s
	}
	unasked = func() []string {
		mu.Lock()
		defer mu.Unlock()
		var names []string
		for setting, s := range deferred {
			if !asked[setting] {
				names = append(names, s.Setting())
			}
		}
		slices.Sort(names)
		return names
	}
	return lookup, unasked
}
