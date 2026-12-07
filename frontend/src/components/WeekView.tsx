import { useId, useState, type ReactNode } from "react";
import type { Task } from "../api";
import {
  addDays,
  daysBetween,
  isoWeek,
  shortDate,
  shortWeekday,
  weekDays,
  weekSpan,
  weekStart,
} from "../dates";
import { compareCompleted, compareOpen, importanceRank } from "../importance";
import { useI18n } from "../i18n/context";
import type { AttachmentActions } from "./AttachmentList";
import TaskRow from "./TaskRow";

type WeekViewProps = {
  tasks: Task[];
  today: string;
  /** The add row, which the view sets beside its overdue and completed panels. */
  addRow: ReactNode;
  /** The switch between the views, which the view sets in its bar. */
  viewSwitch: ReactNode;
  /** The colour legend while it still explains itself, which the view sets below its bar. */
  legend?: ReactNode;
  onToggleDone: (task: Task) => void;
  onDelete: (task: Task) => void;
  onClearCompleted: () => void;
  attachments?: AttachmentActions;
};

/**
 * A day's tasks in the order the week view lists them (Gunnar's design, #728): open before done,
 * then by due time, a timed task before an all-day one, then by importance and creation order.
 */
function compareInADay(left: Task, right: Task) {
  const done = Number(left.state === "DONE") - Number(right.state === "DONE");
  const time = (left.dueTime ?? "99:99").localeCompare(
    right.dueTime ?? "99:99",
  );
  return (
    done ||
    time ||
    importanceRank[right.importance] - importanceRank[left.importance] ||
    left.id - right.id
  );
}

/**
 * The board as a week (#728), from Gunnar's design in Claude: the week's span and number with
 * arrows to move it, a column per day, and panels for what the columns leave out -- overdue tasks,
 * completed ones and those due after the week on screen.
 *
 * Overdue counts from today in any week, and Later from the end of the week shown (Gunnar, #728).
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
  attachments,
}: Readonly<WeekViewProps>) {
  const { messages, locale } = useI18n();
  const [monday, setMonday] = useState(() => weekStart(today));
  const [showCompleted, setShowCompleted] = useState(true);
  const [menuOpen, setMenuOpen] = useState(false);
  const overdueId = useId();
  const completedId = useId();
  const laterId = useId();

  const sunday = addDays(monday, 6);
  const open = tasks.filter((task) => task.state !== "DONE");
  const overdue = open.filter((task) => task.dueDate < today).sort(compareOpen);
  const completed = tasks
    .filter((task) => task.state === "DONE")
    .sort(compareCompleted);
  const later = open.filter((task) => task.dueDate > sunday).sort(compareOpen);
  const thisWeek = monday === weekStart(today);

  const row = (task: Task) => (
    <TaskRow
      key={task.id}
      task={task}
      today={today}
      onToggleDone={onToggleDone}
      onDelete={onDelete}
      attachments={attachments}
    />
  );

  const chooseFromMenu = (action: () => void) => {
    setMenuOpen(false);
    action();
  };

  return (
    <>
      <div className="week-bar">
        <div className="week-title">
          <h2 className="heading-title">{weekSpan(monday, locale)}</h2>
          <span className="small week-number">
            {messages.week.number(isoWeek(monday))}
          </span>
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
          <button
            className="button-quiet"
            type="button"
            onClick={() => setMonday(weekStart(today))}
          >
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
          <div className="week-menu">
            <button
              className="button-quiet"
              type="button"
              aria-label={messages.week.menu}
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen(!menuOpen)}
            >
              <svg
                width="20"
                height="20"
                viewBox="0 0 24 24"
                fill="currentColor"
                aria-hidden="true"
              >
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
                  onClick={() =>
                    chooseFromMenu(() => setShowCompleted(!showCompleted))
                  }
                >
                  {(showCompleted
                    ? messages.week.hideCompleted
                    : messages.week.showCompleted)(completed.length)}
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
          <section
            className="week-panel week-panel--overdue"
            aria-labelledby={overdueId}
          >
            <div className="week-panel-head">
              <h3 id={overdueId}>{messages.sections.overdue}</h3>
              <span className="week-count">
                {messages.week.open(overdue.length)}
              </span>
            </div>
            <ul className="task-list">{overdue.map(row)}</ul>
          </section>
        ) : null}
        {showCompleted ? (
          <section className="week-panel" aria-labelledby={completedId}>
            <div className="week-panel-head">
              <h3 id={completedId}>{messages.week.completed}</h3>
              <span className="week-count">
                {messages.week.count(completed.length)}
              </span>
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
              <p className="board-note small week-empty">
                {messages.week.noneCompleted}
              </p>
            ) : null}
            <ul className="task-list">{completed.map(row)}</ul>
            <p className="small week-panel-note">{messages.completed.note}</p>
          </section>
        ) : null}
      </div>

      <div className="week-wrap">
        <div className="week">
          {weekDays(monday).map((iso, index) => {
            const due = tasks
              .filter((task) => task.dueDate === iso)
              .sort(compareInADay);
            const offset = daysBetween(today, iso);
            const relative =
              offset === 0
                ? messages.dates.today
                : offset === 1
                  ? messages.dates.tomorrow
                  : null;
            const modifiers = [
              offset === 0 ? "week-day--today" : "",
              index >= 5 ? "week-day--weekend" : "",
              thisWeek && offset < 0 ? "week-day--past" : "",
            ];
            const openCount = due.filter(
              (task) => task.state !== "DONE",
            ).length;
            return (
              <section
                key={iso}
                className={["week-day", ...modifiers].filter(Boolean).join(" ")}
                aria-label={new Date(`${iso}T00:00:00Z`).toLocaleDateString(
                  locale,
                  {
                    weekday: "long",
                    day: "numeric",
                    month: "long",
                    timeZone: "UTC",
                  },
                )}
              >
                <h3 className="week-day-head">
                  <span className="week-day-num">{Number(iso.slice(8))}</span>
                  <span>
                    {messages.week.dayName(shortWeekday(iso, locale), relative)}
                  </span>
                  <span className="week-count">
                    {due.length === 0
                      ? messages.week.free
                      : messages.week.open(openCount)}
                  </span>
                </h3>
                {due.length === 0 ? (
                  <p className="board-note small week-empty">
                    {messages.week.nothingDue}
                  </p>
                ) : null}
                <ul className="task-list">{due.map(row)}</ul>
              </section>
            );
          })}
        </div>
      </div>

      <section className="week-panel week-later" aria-labelledby={laterId}>
        <div className="week-panel-head">
          <h3 id={laterId}>{messages.sections.later}</h3>
          <span className="week-count">
            {messages.week.count(later.length)}
          </span>
        </div>
        {later.length === 0 ? (
          <p className="board-note small week-empty">
            {messages.week.nothingLater}
          </p>
        ) : null}
        <ul className="week-later-list">
          {later.map((task) => (
            <li key={task.id} className="week-later-item">
              <span
                className={`task-importance task-importance--${task.importance.toLowerCase()}`}
                aria-hidden="true"
              />
              <span className="visually-hidden">
                {messages.importance.levels[task.importance]}
              </span>
              <span className="week-later-title">{task.description}</span>
              <span className="week-later-date">
                {shortDate(task.dueDate, today, locale)}
                {task.dueTime ? `, ${task.dueTime}` : ""}
              </span>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}

export default WeekView;
