/**
 * Which days the week view has room for (#728): the one place that decides, so the day columns
 * shown and the Later panel, which lists the open tasks the columns do not show, always agree.
 */
import { weekDays, weekStart } from './dates'

/** The widths, in CSS pixels, below which one column fewer fits: Gunnar's design's steps. */
const STEPS = [1259, 1047, 835, 623, 411]

/**
 * How many columns `width` holds: six, the weekend sharing the last, down to one. A width not
 * measured yet, 0, as before layout or where nothing can measure it, holds them all.
 */
export function columnsFor(width: number) {
  return width === 0 ? 6 : 6 - STEPS.filter((step) => width <= step).length
}

/**
 * The days of the week starting on `monday` that `columns` show: all seven in six columns; fewer
 * from today in this week, so a phone shows today, and from Monday in any other.
 */
export function shownDays(monday: string, today: string, columns: number) {
  const days = weekDays(monday)
  if (columns === 6) {
    return days
  }
  return (monday === weekStart(today) ? days.filter((day) => day >= today) : days).slice(0, columns)
}
