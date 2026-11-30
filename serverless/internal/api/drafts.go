package api

import (
	"errors"
	"log/slog"
	"net/http"

	"github.com/guhilling/ai-assisted-todolist/serverless/internal/board"
	"github.com/guhilling/ai-assisted-todolist/serverless/internal/push"
)

// PostApiTasksDrafts starts a draft (#381) for the caller's add form to attach files to before
// Add; 422 when they have board.MaxOpenDrafts open already (#434), as an attachment beyond its
// limits is refused.
func (s *Server) PostApiTasksDrafts(w http.ResponseWriter, r *http.Request) {
	email, ok := s.Caller(r)
	if !ok {
		w.WriteHeader(http.StatusUnauthorized)
		return
	}
	id, started, err := s.Writes.StartDraft(r.Context(), email, s.now())
	if err != nil {
		slog.ErrorContext(r.Context(), "starting a draft failed", "error", err)
		w.WriteHeader(http.StatusInternalServerError)
		return
	}
	if !started {
		slog.InfoContext(r.Context(), "a draft is refused", "reason", "the drafts' limit")
		w.WriteHeader(http.StatusUnprocessableEntity)
		return
	}
	writeJSON(r.Context(), w, http.StatusCreated, DraftResponse{Id: id})
}

// PostApiTasksDraftsIdAdd makes the caller's draft a task, checked as a create is. Adding it again,
// as a retry whose answer was lost does (#427), sets the values on the task it became; a task
// that was never a draft takes them too, as in the Quarkus backend. It is pushed as added (#277),
// but for such a retry, which adds no task.
func (s *Server) PostApiTasksDraftsIdAdd(w http.ResponseWriter, r *http.Request, id int64) {
	email, ok := s.Caller(r)
	if !ok {
		w.WriteHeader(http.StatusUnauthorized)
		return
	}
	req, ok := s.readNew(w, r)
	if !ok {
		return
	}
	// attachmentIds is accepted and does nothing: a draft's attachments come with it, and an
	// undo only ever re-creates a task.
	var t board.Task
	var retried, found bool
	var err error
	if adds, ok := s.Writes.(DraftAdds); ok && s.Notifier != nil {
		t, retried, found, err = adds.AddDraftOrRetry(r.Context(), email, req.task(id), s.now())
	} else {
		t, found, err = s.Writes.AddDraft(r.Context(), email, req.task(id), s.now())
	}
	if errors.Is(err, board.ErrTooManyTasks) {
		slog.InfoContext(r.Context(), "a draft is refused as a task", "reason", "the tasks' limit")
		w.WriteHeader(http.StatusUnprocessableEntity)
		return
	}
	if err != nil {
		slog.ErrorContext(r.Context(), "adding a draft failed", "error", err)
		w.WriteHeader(http.StatusInternalServerError)
		return
	}
	if !found {
		w.WriteHeader(http.StatusNotFound)
		return
	}
	if !retried {
		s.notify(r, email, push.Added, t)
	}
	s.answerTask(w, r, email, http.StatusCreated, t)
}

// DeleteApiTasksDraftsId discards the caller's draft; a task with this id is not found, and
// stays.
func (s *Server) DeleteApiTasksDraftsId(w http.ResponseWriter, r *http.Request, id int64) {
	email, ok := s.Caller(r)
	if !ok {
		w.WriteHeader(http.StatusUnauthorized)
		return
	}
	found, err := s.Writes.DiscardDraft(r.Context(), email, id, s.now())
	if err != nil {
		slog.ErrorContext(r.Context(), "discarding a draft failed", "error", err)
		w.WriteHeader(http.StatusInternalServerError)
		return
	}
	if !found {
		w.WriteHeader(http.StatusNotFound)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
