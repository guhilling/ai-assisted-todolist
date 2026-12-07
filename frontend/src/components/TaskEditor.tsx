import { useEffect, useRef, useState } from 'react'
import type { Task, TaskImportance } from '../api'
import { importanceLevels } from '../importance'
import type { AttachmentActions } from './AttachmentList'
import AttachmentPicker from './AttachmentPicker'
import DueDateField from './DueDateField'
import DueTimeField, { type DueTimeValue } from './DueTimeField'
import { useEscapeWithin } from '../escape'
import { useI18n } from '../i18n/context'

/**
 * What editing may change. The state has its own control: the row's checkbox. The due time and
 * zone come only when either changed, and then together, `null` for none; otherwise the save sends
 * the task's own, and an all-day task's none, which the backend reads as keeping them (#497).
 */
export type TaskEdit = Pick<Task, 'description' | 'dueDate' | 'importance'> & Partial<Pick<Task, 'dueTime' | 'timeZone'>>

type TaskEditorProps = {
  task: Task
  saving: boolean
  onSave: (changes: TaskEdit) => void
  onCancel: () => void
  /** Attaching files (#204); left out, the editor offers none. */
  attachments?: AttachmentActions
  /**
   * Whether Escape cancels the edit, as it does in a row; the week view's popup turns it off
   * (#728), where an edit is not to be lost to one key press and Cancel is the way out.
   */
  cancelOnEscape?: boolean
}

/**
 * A row turned into a form, for correcting a task that already exists.
 *
 * It offers the same fields as adding a task, in the same layout, so editing needs no
 * new vocabulary. Unlike adding, the due date may stay in the past: a task that came due
 * yesterday is still yesterday's, and the backend accepts that on an update for the same
 * reason. Escape and Cancel discard; nothing reaches the server until Save. While a save is on
 * its way neither does anything (#431): the editor stays until the save has an answer.
 */
function TaskEditor({ task, saving, onSave, onCancel, attachments, cancelOnEscape = true }: Readonly<TaskEditorProps>) {
  const { messages } = useI18n()
  const [description, setDescription] = useState(task.description)
  const [dueDate, setDueDate] = useState(task.dueDate)
  const [importance, setImportance] = useState<TaskImportance>(task.importance)
  const [dueTime, setDueTime] = useState<DueTimeValue>({ time: task.dueTime ?? '', zone: task.timeZone ?? null })
  const descriptionRef = useRef<HTMLInputElement>(null)
  const form = useRef<HTMLFormElement>(null)

  useEscapeWithin(form, saving || !cancelOnEscape ? () => {} : onCancel)

  useEffect(() => {
    descriptionRef.current?.focus()
  }, [])

  const blank = description.trim() === ''

  return (
    <form
      ref={form}
      className="add-form task-editor"
      aria-label={messages.editor.label(task.description)}
      onSubmit={(event) => {
        event.preventDefault()
        if (!blank) {
          const timeChanged = dueTime.time !== (task.dueTime ?? '') || dueTime.zone !== (task.timeZone ?? null)
          onSave({
            description: description.trim(),
            dueDate,
            importance,
            ...(timeChanged ? { dueTime: dueTime.time === '' ? null : dueTime.time, timeZone: dueTime.zone } : {}),
          })
        }
      }}
    >
      <input
        ref={descriptionRef}
        className="add-description"
        aria-label={messages.editor.description}
        value={description}
        onChange={(event) => setDescription(event.target.value)}
      />

      <div className="add-controls">
        <DueDateField value={dueDate} onChange={setDueDate} />
        <DueTimeField value={dueTime} onChange={setDueTime} />
        <label className="add-field">
          <span>{messages.importance.label}</span>
          <select value={importance} onChange={(event) => setImportance(event.target.value as TaskImportance)}>
            {importanceLevels.map((level) => (
              <option key={level} value={level}>
                {messages.importance.levels[level]}
              </option>
            ))}
          </select>
        </label>
        <div className="add-actions">
          <button type="button" className="button-quiet" onClick={onCancel} disabled={saving}>
            {messages.editor.cancel}
          </button>
          <button type="submit" className="button-primary" disabled={saving || blank}>
            {saving ? messages.editor.saving : messages.editor.save}
          </button>
        </div>
      </div>
      {attachments ? <AttachmentPicker task={task} actions={attachments} /> : null}
    </form>
  )
}

export default TaskEditor
