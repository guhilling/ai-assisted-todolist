package store

import (
	"context"
	"testing"
)

func TestAnAddRetriedAfterItWentThroughSaysSo(t *testing.T) {
	// So that a retry whose answer was lost does not push "Added" a second time (#277).
	client, table := localTable(t)
	w := NewWrites(client, table)
	ctx := context.Background()
	id := startDraft(t, w, one, started)

	added, retried, found, err := w.AddDraftOrRetry(ctx, one, withID(newTask("Its answer was lost"), id), started)
	if err != nil || !found || retried || added.Description != "Its answer was lost" {
		t.Fatalf("first: %+v, retried %v, found %v, %v", added, retried, found, err)
	}
	again, retried, found, err := w.AddDraftOrRetry(ctx, one, withID(newTask("Typo fixed"), id), started)
	if err != nil || !found || !retried || again.Description != "Typo fixed" {
		t.Errorf("again: %+v, retried %v, found %v, %v", again, retried, found, err)
	}
	if _, retried, found, _ := w.AddDraftOrRetry(ctx, one, withID(newTask("None such"), id+100), started); found || retried {
		t.Errorf("neither a draft nor a task: found %v, retried %v", found, retried)
	}
}
