import { useEffect, useId, useRef, useState } from 'react'
import type { Task } from '../api'
import { bucketOf, describeDueDate, daysBetween, weekdayBeside } from '../dates'
import { describeDueTime, dueZone } from '../dueTime'
import AttachmentList, { type AttachmentActions } from './AttachmentList'
import TaskEditor, { type TaskEdit } from './TaskEditor'
import { useI18n } from '../i18n/context'
import { useHoldView } from '../boardView'

/** What, inside a task's section, keeps its own click rather than opening the editor (#593). */
const CONTROLS = 'a, button, input, select, textarea, summary, label, [role], [tabindex], [contenteditable]'

type TaskRowProps = {
  task: Task
  today: string
  onToggleDone: (task: Task) => void
  onDelete: (task: Task) => void
  /**
   * Saves an edit and says whether it went, so the row knows whether to close its editor.
   * Left out, the row offers no editing -- which is how the completed section stays read-only.
   */
  onEdit?: (task: Task, changes: TaskEdit) => Promise<boolean>
  /** What the row may do with the task's files (#204); left out, it shows none. */
  attachments?: AttachmentActions
  /**
   * Whether where the row stands says its date already, as the week view's day columns do (#728):
   * then the row shows the time alone, as under the list's Today and Tomorrow.
   */
  dateShownAround?: boolean
  /**
   * Opens the task elsewhere, as the week view's popup does (#728): given, a click on the task
   * opens it rather than the inline editor, and the menu offers Details, the keyboard's way there.
   */
  onOpen?: (task: Task) => void
}

/**
 * One line of the board: a checkbox, what needs doing, and when. The checkbox alone ticks the
 * task off; a click on what needs doing opens the editor (#593), as a tap on a row does in the app.
 *
 * The checkbox is a real `input type="checkbox"` rather than a styled button, so its keyboard
 * handling, focus ring and screen-reader role come for free and cannot drift. Its accessible
 * name carries the description, because a board of identically-named checkboxes is unusable
 * to anyone not looking at it.
 */
function TaskRow({
  task,
  today,
  onToggleDone,
  onDelete,
  onEdit,
  attachments,
  dateShownAround,
  onOpen,
}: Readonly<TaskRowProps>) {
  const { messages, locale } = useI18n()
  const done = task.state === 'DONE'
  const overdue = !done && daysBetween(today, task.dueDate) < 0
  // An open task due today or tomorrow sits under a heading that says exactly that, so its row
  // does not repeat it. Every other section spans several days (or, for completed tasks, none), so
  // there the row says which.
  const dueSaidByHeading = dateShownAround || (!done && ['today', 'tomorrow'].includes(bucketOf(task.dueDate, today)))
  const weekday = weekdayBeside(task.dueDate, today, locale)
  const time = describeDueTime(task, messages.dates, locale)
  const zone = dueZone(task, messages.dates)
  // A zoned task's zone (#523) leads what the row says of when -- its date, or its time where the
  // heading says the date -- inside that item, so a narrow row never breaks the two apart.
  const zoneLabel = zone ? (
    <>
      <span className="task-zone">{zone}</span>{'\u00a0'}
    </>
  ) : null
  // Per row, not per task: the week view shows a task twice, in its day column and a panel (#728).
  const inputId = `task-${task.id}-${useId()}`
  const menu = useRef<HTMLDetailsElement>(null)
  const summary = useRef<HTMLElement>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const [editing, setEditing] = useState(false)
  useHoldView(editing)
  const [saving, setSaving] = useState(false)
  const returnFocus = useRef(false)
  const editable = onEdit !== undefined && !done

  /**
   * Leaving the editor puts focus back on the menu button it was opened from. Without this it
   * falls to the page body when the form unmounts, and a keyboard user starts over at the top.
   */
  useEffect(() => {
    if (!editing && returnFocus.current) {
      returnFocus.current = false
      summary.current?.focus()
    }
  }, [editing])

  const closeEditor = () => {
    returnFocus.current = true
    setEditing(false)
  }

  const save = async (changes: TaskEdit) => {
    setSaving(true)
    const saved = (await onEdit?.(task, changes)) ?? false
    setSaving(false)
    if (saved) {
      closeEditor()
    }
  }

  /**
   * A native `<details>` has no notion of dismissal: it stays open until something closes it,
   * so without this every menu opened piles up over the board. Escape closes it too and puts
   * focus back on the trigger, because dismissing from the keyboard otherwise leaves focus on
   * a button that has just been hidden.
   *
   * The click is tested for being inside this menu rather than relying on the listener being
   * attached after the opening click. React can flush the effect while that click is still
   * propagating, which closed the menu the instant it opened -- in a real browser, though not
   * in jsdom, so only the end-to-end run caught it.
   */
  useEffect(() => {
    if (!menuOpen) {
      return
    }

    const closeUnlessInside = (event: MouseEvent) => {
      if (!menu.current?.contains(event.target as Node)) {
        setMenuOpen(false)
      }
    }

    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMenuOpen(false)
        summary.current?.focus()
      }
    }

    document.addEventListener('click', closeUnlessInside)
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('click', closeUnlessInside)
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [menuOpen])

  if (editing) {
    return (
      <li className="task-row task-row--editing">
        <TaskEditor
          task={task}
          saving={saving}
          onSave={(changes) => void save(changes)}
          onCancel={closeEditor}
          attachments={attachments}
        />
      </li>
    )
  }

  return (
    <li className={`task-row${done ? ' task-row--done' : ''}`}>
      <input
        className="task-check"
        type="checkbox"
        id={inputId}
        checked={done}
        onChange={() => onToggleDone(task)}
        aria-label={messages.row.markDone(task.description)}
      />
      {/*
        * Only the checkbox ticks a task off (#593): a click or a tap anywhere in the task's section,
        * its whole height, opens the editor, as the menu's Edit does -- but for a control in it,
        * such as an attachment, which keeps its own click, and a click that ended a selection, so
        * the text can still be copied. Text, not a button: the keyboard and screen readers have that
        * Edit already, and a second control named "Edit ..." in every row would be one more to
        * pass. On a completed row, which is read-only, it is text alone. Where the row opens its
        * task elsewhere (`onOpen`, the week view's popup, #728), a click opens that instead, a
        * completed row's too, and the menu's Details is the keyboard's way.
        */}
      {/* oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions -- a pointer convenience; the menu's Edit or Details is the keyboard's way */}
      <div // NOSONAR -- S1082, S6848: as for oxlint above (doc/decisions/build-and-dependencies.md)
        className={`task-body${editable || onOpen ? ' task-body--edit' : ''}`}
        onClick={
          editable || onOpen
            ? (event) => {
                // A control keeps its own click: anything focusable, or with a role of its own.
                const target = event.target
                if (!(target instanceof Element) || target.closest(CONTROLS)) {
                  return
                }
                if (window.getSelection()?.toString()) {
                  return
                }
                setMenuOpen(false)
                if (onOpen) {
                  onOpen(task)
                } else {
                  setEditing(true)
                }
              }
            : undefined
        }
      >
        <span className="task-description">{task.description}</span>
        <p className="task-meta">
          {/*
            * Importance leads the line, so it needs no separator before it, and it is a dot
            * rather than a word because "Medium" on every row is noise. The three are told
            * apart by fill as well as by colour -- hollow, solid, ringed -- because colour
            * alone conveys nothing to a screen reader, which gets the word instead.
            */}
          <span className={`task-importance task-importance--${task.importance.toLowerCase()}`}>
            <span className="visually-hidden">{messages.importance.levels[task.importance]}</span>
          </span>
          {dueSaidByHeading ? null : (
            <>
              <span className={overdue ? 'task-due task-due--overdue' : 'task-due'}>
                {zoneLabel}
                {describeDueDate(task.dueDate, today, messages.dates, locale)}
              </span>
              {/* "Today" and "Tomorrow" do not say which day that is (#337): an item of its own. */}
              {weekday ? <span>{weekday}</span> : null}
            </>
          )}
          {/* Under any heading: no heading says the time (#476). */}
          {time ? (
            <span className="task-time">
              {dueSaidByHeading ? zoneLabel : null}
              {time}
            </span>
          ) : null}
        </p>
        {attachments ? <AttachmentList task={task} actions={attachments} removable={editable} /> : null}
      </div>
      <details className="task-menu" ref={menu} open={menuOpen}>
        <summary
          ref={summary}
          aria-label={messages.row.actions(task.description)}
          onClick={(event) => {
            // The native toggle is suppressed so `menuOpen` is the only thing that decides,
            // rather than racing the `toggle` event, which browsers fire asynchronously.
            event.preventDefault()
            setMenuOpen((open) => !open)
          }}
        >
          ⋯
        </summary>
        <div className="task-menu-items">
          {onOpen ? (
            <button
              type="button"
              onClick={() => {
                setMenuOpen(false)
                onOpen(task)
              }}
            >
              {messages.row.details}
            </button>
          ) : null}
          {editable && !onOpen ? (
            <button
              type="button"
              onClick={() => {
                setMenuOpen(false)
                setEditing(true)
              }}
            >
              {messages.row.edit}
            </button>
          ) : null}
          <button
            type="button"
            className="task-menu-danger"
            onClick={() => {
              setMenuOpen(false)
              onDelete(task)
            }}
          >
            {messages.row.delete}
          </button>
        </div>
      </details>
    </li>
  )
}

export default TaskRow
