import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import type { Task } from '../api'
import { addDays, dayName, daysBetween, isoWeek, shortWeekday, weekSpan, weekStart } from '../dates'
import { describeDue, dueClockHere } from '../dueTime'
import { compareCompleted, compareOpen, compareWithinADay } from '../importance'
import { useI18n } from '../i18n/context'
import type { AttachmentActions } from './AttachmentList'
import TaskPopup from './TaskPopup'
import type { TaskEdit } from './TaskEditor'
import TaskRow from './TaskRow'
import { columnsFor, shownDays } from '../weekLayout'

type WeekViewProps = {
  tasks: Task[]
  today: string
  /** The add row, which the view sets beside its overdue and completed panels. */
  addRow: ReactNode
  /** The switch between the views, which the view sets in its bar. */
  viewSwitch: ReactNode
  /** The colour legend while it still explains itself, which the view sets below its bar. */
  legend?: ReactNode
  onToggleDone: (task: Task) => void
  onDelete: (task: Task) => void
  onClearCompleted: () => void
  /** Saves an edit made in a task's popup, and says whether it went. */
  onEdit: (task: Task, changes: TaskEdit) => Promise<boolean>
  attachments?: AttachmentActions
}

/**
 * A day's tasks in the order the week view lists them (Gunnar's design, #728): open before done,
 * then by when they are due on this device's clock, a timed task before an all-day one, then as
 * the list orders a day, by importance and creation order.
 */
function compareInADay(left: Task, right: Task) {
  const done = Number(left.state === 'DONE') - Number(right.state === 'DONE')
  const time = (dueClockHere(left) ?? '99:99').localeCompare(dueClockHere(right) ?? '99:99')
  return done || time || compareWithinADay(left, right)
}

/**
 * The board as a week (#728), from Gunnar's design in Claude: the week's span and number with
 * arrows to move it, a column per day, and panels for overdue tasks, completed ones, and the open
 * ones the columns do not show.
 *
 * Overdue counts from today in any week; Later holds every open task from today on that is not in
 * the week shown, before it or after it, so nothing drops out of sight (Gunnar, #728).
 * The weekend shares one column, as the design halves it. Narrow screens show fewer days, starting
 * today in this week: that is the stylesheet's, by the width the columns have.
 */
function WeekView({
  tasks,
  today,
  addRow,
  viewSwitch,
  legend,
  onToggleDone,
  onDelete,
  onClearCompleted,
  onEdit,
  attachments,
}: Readonly<WeekViewProps>) {
  const { messages, locale } = useI18n()
  const [monday, setMonday] = useState(() => weekStart(today))
  const [showCompleted, setShowCompleted] = useState(true)
  const [menuOpen, setMenuOpen] = useState(false)
  /** The task whose popup is open, by id, so it shows the task as it is now; none once it is gone. */
  const [openId, setOpenId] = useState<Task['id'] | null>(null)
  const opened = tasks.find((task) => task.id === openId)
  const overdueId = useId()
  const completedId = useId()
  const laterId = useId()

  // The days' own width decides how many fit (`weekLayout.ts`), and so what Later must list.
  const wrap = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  useLayoutEffect(() => {
    if (!wrap.current || typeof ResizeObserver === 'undefined') {
      return
    }
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width))
    observer.observe(wrap.current)
    return () => observer.disconnect()
  }, [])
  const columns = columnsFor(width)
  const days = shownDays(monday, today, columns)
  const open = tasks.filter((task) => task.state !== 'DONE')
  const overdue = open.filter((task) => task.dueDate < today).sort(compareOpen)
  const completed = tasks.filter((task) => task.state === 'DONE').sort(compareCompleted)
  const later = open.filter((task) => task.dueDate >= today && !days.includes(task.dueDate)).sort(compareOpen)

  /** A task's row; in a day column, whose heading says the day, the row shows its time alone. */
  const row = (task: Task, inDayColumn = false) => (
    <TaskRow
      key={task.id}
      task={task}
      today={today}
      onToggleDone={onToggleDone}
      onDelete={onDelete}
      attachments={attachments}
      dateShownAround={inDayColumn}
      onOpen={(opening) => setOpenId(opening.id)}
    />
  )

  const menu = useRef<HTMLDivElement>(null)
  const menuButton = useRef<HTMLButtonElement>(null)
  // Closed by a click anywhere else and by Escape, which hands focus back, as a row's menu is.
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
        menuButton.current?.focus()
      }
    }
    document.addEventListener('click', closeUnlessInside)
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('click', closeUnlessInside)
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [menuOpen])

  const closePopup = useCallback(() => setOpenId(null), [])
  /** Where the focus goes when what opened the popup is gone: the week's own heading. */
  const heading = useRef<HTMLHeadingElement>(null)
  const focusHeading = useCallback(() => heading.current?.focus(), [])

  const chooseFromMenu = (action: () => void) => {
    setMenuOpen(false)
    // The item chosen goes with the menu: focus returns to its button, as on Escape.
    menuButton.current?.focus()
    action()
  }

  return (
    <>
      <div className="week-bar">
        <div className="week-title">
          <h2 className="heading-title" ref={heading} tabIndex={-1}>
            {weekSpan(monday, locale)}
          </h2>
          <span className="small week-number">{messages.week.number(isoWeek(monday))}</span>
        </div>
        <div className="week-nav">
          <button
            className="button-quiet"
            type="button"
            aria-label={messages.week.previous}
            onClick={() => setMonday(addDays(monday, -7))}
          >
            <svg
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M15 18l-6-6 6-6" />
            </svg>
          </button>
          <button className="button-quiet" type="button" onClick={() => setMonday(weekStart(today))}>
            {messages.dates.today}
          </button>
          <button
            className="button-quiet"
            type="button"
            aria-label={messages.week.next}
            onClick={() => setMonday(addDays(monday, 7))}
          >
            <svg
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M9 18l6-6-6-6" />
            </svg>
          </button>
        </div>
        <div className="week-actions">
          {viewSwitch}
          <div className="week-menu" ref={menu}>
            <button
              ref={menuButton}
              className="button-quiet"
              type="button"
              aria-label={messages.week.menu}
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen(!menuOpen)}
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <circle cx="5" cy="12" r="2" />
                <circle cx="12" cy="12" r="2" />
                <circle cx="19" cy="12" r="2" />
              </svg>
            </button>
            {menuOpen ? (
              <div className="task-menu-items week-menu-items" role="menu">
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => chooseFromMenu(() => setShowCompleted(!showCompleted))}
                >
                  {(showCompleted ? messages.week.hideCompleted : messages.week.showCompleted)(completed.length)}
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="task-menu-danger"
                  disabled={completed.length === 0}
                  onClick={() => chooseFromMenu(onClearCompleted)}
                >
                  {messages.completed.clear}
                </button>
              </div>
            ) : null}
          </div>
        </div>
      </div>

      {legend}

      <div className="week-top">
        {addRow}
        {overdue.length > 0 ? (
          <section className="week-panel week-panel--overdue" aria-labelledby={overdueId}>
            <div className="week-panel-head">
              <h3 id={overdueId}>{messages.sections.overdue}</h3>
              <span className="week-count">{messages.week.open(overdue.length)}</span>
            </div>
            <ul className="task-list">{overdue.map((task) => row(task))}</ul>
          </section>
        ) : null}
        {showCompleted ? (
          <section className="week-panel" aria-labelledby={completedId}>
            <div className="week-panel-head">
              <h3 id={completedId}>{messages.week.completed}</h3>
              <span className="week-count">{messages.week.count(completed.length)}</span>
              <button
                className="button-quiet week-panel-close"
                type="button"
                aria-label={messages.week.closeCompleted}
                onClick={() => setShowCompleted(false)}
              >
                <svg
                  width="16"
                  height="16"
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
            </div>
            {completed.length === 0 ? (
              <p className="board-note small week-empty">{messages.week.noneCompleted}</p>
            ) : null}
            <ul className="task-list">{completed.map((task) => row(task))}</ul>
            <p className="small week-panel-note">{messages.completed.note}</p>
          </section>
        ) : null}
      </div>

      <div className="week-wrap" ref={wrap}>
        <div
          className={columns === 6 ? 'week week--full' : 'week'}
          style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
        >
          {days.map((iso, index) => {
            const due = tasks.filter((task) => task.dueDate === iso).sort(compareInADay)
            const offset = daysBetween(today, iso)
            const relative = offset === 0 ? messages.dates.today : offset === 1 ? messages.dates.tomorrow : null
            const modifiers = [
              offset === 0 ? 'week-day--today' : '',
              columns === 6 && index >= 5 ? 'week-day--weekend' : '',
            ]
            const openCount = due.filter((task) => task.state !== 'DONE').length
            return (
              <section
                key={iso}
                className={['week-day', ...modifiers].filter(Boolean).join(' ')}
                aria-label={dayName(iso, locale)}
              >
                <h3 className="week-day-head">
                  <span className="week-day-num">{Number(iso.slice(8))}</span>
                  <span>{messages.week.dayName(shortWeekday(iso, locale), relative)}</span>
                  <span className="week-count">
                    {due.length === 0 ? messages.week.free : messages.week.open(openCount)}
                  </span>
                </h3>
                {due.length === 0 ? <p className="board-note small week-empty">{messages.week.nothingDue}</p> : null}
                <ul className="task-list">{due.map((task) => row(task, true))}</ul>
              </section>
            )
          })}
        </div>
      </div>

      <section className="week-panel week-later" aria-labelledby={laterId}>
        <div className="week-panel-head">
          <h3 id={laterId}>{messages.sections.later}</h3>
          <span className="week-count">{messages.week.count(later.length)}</span>
        </div>
        {later.length === 0 ? <p className="board-note small week-empty">{messages.week.nothingLater}</p> : null}
        <ul className="week-later-list">
          {later.map((task) => (
            <li key={task.id}>
              <button type="button" className="week-later-item" onClick={() => setOpenId(task.id)}>
                <span
                  className={`task-importance task-importance--${task.importance.toLowerCase()}`}
                  aria-hidden="true"
                />
                <span className="visually-hidden">{messages.importance.levels[task.importance]}</span>
                <span className="week-later-title">{task.description}</span>
                <span className="week-later-date">
                  {describeDue(task, today, messages.dates, locale)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </section>
      {opened ? (
        <TaskPopup
          key={opened.id}
          task={opened}
          today={today}
          onClose={closePopup}
          onToggleDone={onToggleDone}
          onEdit={onEdit}
          attachments={attachments}
          fallbackFocus={focusHeading}
        />
      ) : null}
    </>
  )
}

export default WeekView
