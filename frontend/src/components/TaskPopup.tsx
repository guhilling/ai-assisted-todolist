import { useEffect, useId, useRef, useState } from 'react'
import type { Task } from '../api'
import { daysBetween } from '../dates'
import { describeDue } from '../dueTime'
import { useModalDialog } from '../modalDialog'
import { useI18n } from '../i18n/context'
import AttachmentList, { type AttachmentActions } from './AttachmentList'
import TaskEditor, { type TaskEdit } from './TaskEditor'
import { useHoldView } from '../boardView'

type TaskPopupProps = {
  task: Task
  today: string
  onClose: () => void
  onToggleDone: (task: Task) => void
  /** Saves an edit and says whether it went, so the popup knows whether to show the details again. */
  onEdit: (task: Task, changes: TaskEdit) => Promise<boolean>
  /** What the popup may do with the task's files; left out, it shows none. */
  attachments?: AttachmentActions
  /** Where the focus goes when what opened the popup is gone, as a Later item is once its task is done. */
  fallbackFocus?: () => void
}

/**
 * One task, opened from the week view (#728): what it is, whether it is open, overdue or
 * completed, when it is due, its importance and its files, with Edit and Complete -- or Reopen for
 * a completed task, which, as in the list, is not edited. Edit puts the list's editor in place of
 * the details, and saving shows them again.
 *
 * Gunnar's design in Claude; a popup in the week view only, where a day column is too narrow for
 * the list's inline editor. A modal `<dialog>`, as the file preview is (`modalDialog.ts`), so the
 * board behind it is out of reach and the keyboard stays in it; Escape, and a click beside it,
 * close it too -- but not while a task is edited in it, where Escape is the editor's and its
 * popovers', and a stray click would throw the edit away.
 */
function TaskPopup({
  task,
  today,
  onClose,
  onToggleDone,
  onEdit,
  attachments,
  fallbackFocus,
}: Readonly<TaskPopupProps>) {
  const { messages, locale } = useI18n()
  const [editingAsked, setEditing] = useState(false)
  const [failed, setFailed] = useState(false)
  const [saving, setSaving] = useState(false)
  const titleId = useId()
  const done = task.state === 'DONE'
  // A completed task is not edited, as in the list: should the task become completed while its
  // editor is open -- a failed Reopen restores it so -- the details show again.
  const editing = editingAsked && !done
  useHoldView(editing)
  const {
    dialog,
    firstFocus: close,
    backdrop,
  } = useModalDialog(onClose, {
    mayClose: () => !editing,
    fallbackFocus,
  })

  // Leaving the editor, saved or cancelled, puts the focus on Edit, where it was, rather than
  // letting it fall out of the dialog with the form, as the list's rows hand it to their menu.
  const edit = useRef<HTMLButtonElement>(null)
  const wasEditing = useRef(false)
  useEffect(() => {
    if (wasEditing.current && !editing) {
      edit.current?.focus()
    }
    wasEditing.current = editing
  }, [editing])

  const save = async (changes: TaskEdit) => {
    setSaving(true)
    setFailed(false)
    const saved = await onEdit(task, changes)
    setSaving(false)
    // A refusal is said here, in the dialog: the board's banner is behind it, out of reach.
    setFailed(!saved)
    if (saved) {
      setEditing(false)
    }
  }

  const overdue = !done && daysBetween(today, task.dueDate) < 0

  return (
    <dialog // NOSONAR -- S1082, S6847: a pointer's way to close; the keyboard's is Escape
      ref={dialog}
      className="task-popup-backdrop"
      aria-labelledby={titleId}
      {...backdrop}
    >
      <div className="task-popup">
        <div className="task-popup-head">
          <span className={`task-importance task-importance--${task.importance.toLowerCase()}`} aria-hidden="true" />
          <span className="task-popup-state">
            {done ? messages.popup.completed : overdue ? messages.popup.overdue : messages.popup.open}
          </span>
          {editing ? null : (
            <button
              ref={close}
              type="button"
              className="button-quiet task-popup-close"
              aria-label={messages.popup.close}
              onClick={onClose}
            >
              <svg
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                aria-hidden="true"
              >
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          )}
        </div>
        {editing ? (
          <>
            <h2 id={titleId} className="visually-hidden">
              {task.description}
            </h2>
            {failed ? (
              <p className="task-popup-failed" role="alert">
                {messages.errors.updateTask}
              </p>
            ) : null}
            <TaskEditor
              task={task}
              saving={saving}
              onSave={(changes) => void save(changes)}
              onCancel={() => {
                setFailed(false)
                setEditing(false)
              }}
              attachments={attachments}
              cancelOnEscape={false}
            />
          </>
        ) : (
          <>
            <h2 id={titleId} className="task-popup-title">
              {task.description}
            </h2>
            <dl className="task-popup-facts">
              <dt>{messages.popup.due}</dt>
              <dd className={overdue ? 'task-due--overdue' : undefined}>
                {describeDue(task, today, messages.dates, locale)}
              </dd>
              <dt>{messages.importance.label}</dt>
              <dd>{messages.importance.levels[task.importance]}</dd>
            </dl>
            {attachments && (task.attachments?.length ?? 0) > 0 ? (
              <div>
                <p className="task-popup-label">{messages.popup.files}</p>
                <AttachmentList task={task} actions={attachments} removable={false} />
              </div>
            ) : null}
            <div className="task-popup-actions">
              {done ? null : (
                <button ref={edit} type="button" className="button-quiet" onClick={() => setEditing(true)}>
                  {messages.row.edit}
                </button>
              )}
              <button
                type="button"
                className="button-primary"
                onClick={() => {
                  onToggleDone(task)
                  onClose()
                }}
              >
                {done ? messages.popup.reopen : messages.popup.complete}
              </button>
            </div>
          </>
        )}
      </div>
    </dialog>
  )
}

export default TaskPopup
