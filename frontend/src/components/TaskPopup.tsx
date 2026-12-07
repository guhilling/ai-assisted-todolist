import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { Task } from '../api'
import { daysBetween, shortDate } from '../dates'
import { describeDueTime, dueZone } from '../dueTime'
import { useI18n } from '../i18n/context'
import AttachmentList, { type AttachmentActions } from './AttachmentList'
import TaskEditor, { type TaskEdit } from './TaskEditor'

type TaskPopupProps = {
  task: Task
  today: string
  onClose: () => void
  onToggleDone: (task: Task) => void
  /** Saves an edit and says whether it went, so the popup knows whether to show the details again. */
  onEdit: (task: Task, changes: TaskEdit) => Promise<boolean>
  /** What the popup may do with the task's files; left out, it shows none. */
  attachments?: AttachmentActions
}

/**
 * One task, opened from the week view (#728): what it is, whether it is open, overdue or
 * completed, when it is due, its importance and its files, with Edit and Complete -- or Reopen for
 * a completed task, which, as in the list, is not edited. Edit puts the list's editor in place of
 * the details, and saving shows them again.
 *
 * Gunnar's design in Claude; a popup in the week view only, where a day column is too narrow for
 * the list's inline editor. A modal `<dialog>`, as the file preview is, so the board behind it is
 * out of reach and the keyboard stays in it; Escape, and a click beside it, close it too.
 */
function TaskPopup({ task, today, onClose, onToggleDone, onEdit, attachments }: Readonly<TaskPopupProps>) {
  const { messages, locale } = useI18n()
  const [editing, setEditing] = useState(false)
  const [saving, setSaving] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  const close = useRef<HTMLButtonElement>(null)
  const titleId = useId()
  // Whether the press now ending began on the backdrop, as in the file preview: a selection begun
  // in the popup and let go beside it must not close it.
  const pressedOnBackdrop = useRef(false)
  const done = task.state === 'DONE'

  // Modal where the browser can (jsdom cannot), the focus on Close, and back to what had it before.
  useLayoutEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const element = dialog.current
    if (element && !element.open) {
      if (typeof element.showModal === 'function') {
        element.showModal()
      } else {
        element.setAttribute('open', '')
      }
    }
    close.current?.focus()
    return () => {
      if (element?.open && typeof element.close === 'function') {
        element.close()
      }
      opener?.focus()
    }
  }, [])

  // Escape, which a modal dialog reports as a cancel and would act on by closing itself.
  useEffect(() => {
    const element = dialog.current
    const onCancel = (event: Event) => {
      event.preventDefault()
      onClose()
    }
    element?.addEventListener('cancel', onCancel)
    return () => element?.removeEventListener('cancel', onCancel)
  }, [onClose])

  const save = async (changes: TaskEdit) => {
    setSaving(true)
    const saved = await onEdit(task, changes)
    setSaving(false)
    if (saved) {
      setEditing(false)
    }
  }

  const overdue = !done && daysBetween(today, task.dueDate) < 0
  const time = describeDueTime(task, messages.dates, locale)
  const due = [dueZone(task, messages.dates), shortDate(task.dueDate, today, locale)].filter(Boolean).join(' ')

  return (
    <dialog // NOSONAR -- S1082, S6847: a pointer's way to close; the keyboard's is Escape
      ref={dialog}
      className="task-popup-backdrop"
      aria-labelledby={titleId}
      onMouseDown={(event) => {
        pressedOnBackdrop.current = event.target === event.currentTarget
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget && pressedOnBackdrop.current) {
          onClose()
        }
        pressedOnBackdrop.current = false
      }}
    >
      <div className="task-popup">
        <div className="task-popup-head">
          <span className={`task-importance task-importance--${task.importance.toLowerCase()}`} aria-hidden="true" />
          <span className="task-popup-state">
            {done ? messages.popup.completed : overdue ? messages.popup.overdue : messages.popup.open}
          </span>
          <button ref={close} type="button" className="button-quiet task-popup-close" aria-label={messages.popup.close} onClick={onClose}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>
        {editing ? (
          <>
            <h2 id={titleId} className="visually-hidden">
              {task.description}
            </h2>
            <ul className="task-list">
              <li className="task-row task-row--editing">
                <TaskEditor
                  task={task}
                  saving={saving}
                  onSave={(changes) => void save(changes)}
                  onCancel={() => setEditing(false)}
                  attachments={attachments}
                />
              </li>
            </ul>
          </>
        ) : (
          <>
            <h2 id={titleId} className="task-popup-title">
              {task.description}
            </h2>
            <dl className="task-popup-facts">
              <dt>{messages.popup.due}</dt>
              <dd className={overdue ? 'task-due--overdue' : undefined}>{time ? `${due}, ${time}` : due}</dd>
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
                <button type="button" className="button-quiet" onClick={() => setEditing(true)}>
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
