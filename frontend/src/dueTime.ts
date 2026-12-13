import type { TaskResponse } from './generated/types'
import { shortDate, shortWeekday, todayIso, type DateWords } from './dates'

/**
 * How a task's due time reads on a row (#475): the time alone, or, for a task tied to a time zone
 * that is due at another time here, the time there and the time here. The zone itself is not in it:
 * the row names it first, before the date (#523, `dueZone`).
 *
 * Apart from `dates.ts` because a due date stays a date without a clock there. No time-zone
 * database is needed: the time and day there are the task's own, and the time and day here come
 * from `dueAt`, the moment the backend worked out, read by the device's clock.
 */
export function describeDueTime(
  task: Pick<TaskResponse, 'dueDate' | 'dueTime' | 'timeZone' | 'dueAt'>,
  words: DateWords,
  locale: string,
  clock: (instant: Date) => LocalTime = localTime,
): string | null {
  if (!task.dueTime) {
    return null
  }
  if (!task.timeZone) {
    return task.dueTime
  }
  const moment = task.dueAt ? new Date(task.dueAt) : null
  // No moment, or one this device cannot read: the time there is all that can be said.
  if (!moment || Number.isNaN(moment.getTime())) {
    return task.dueTime
  }
  const here = clock(moment)
  if (here.date === task.dueDate) {
    return here.time === task.dueTime ? task.dueTime : words.elsewhere(task.dueTime, here.time)
  }
  return words.elsewhere(
    `${shortWeekday(task.dueDate, locale)} ${task.dueTime}`,
    `${shortWeekday(here.date, locale)} ${here.time}`,
  )
}

/**
 * The time zone a task's row names before its date (#523), worded: "Berlin:" for a task tied to
 * one, and none for a task that follows wherever its owner is -- most tasks, which so stay as they
 * were.
 */
export function dueZone(task: Pick<TaskResponse, 'dueTime' | 'timeZone'>, words: DateWords): string | null {
  return task.dueTime && task.timeZone ? words.inZone(zoneName(task.timeZone)) : null
}

/** A day and a time on a clock, as the API writes them: `yyyy-mm-dd` and `HH:mm`. */
/**
 * When a task is due on this device's clock, to the minute, for ordering a day's tasks (#728): a
 * floating task's own time, a zoned task's moment read here; null for an all-day task. A zoned
 * task whose moment cannot be read here keeps its own time.
 */
export function dueClockHere(
  task: Pick<TaskResponse, 'dueTime' | 'timeZone' | 'dueAt'>,
  clock: (instant: Date) => LocalTime = localTime,
): string | null {
  if (!task.dueTime) {
    return null
  }
  const moment = task.timeZone && task.dueAt ? new Date(task.dueAt) : null
  return moment && !Number.isNaN(moment.getTime()) ? clock(moment).time : task.dueTime
}

/**
 * A task's due date with its time, as the week view's Later list and popup say it (#728): a zoned
 * task's zone first (#523), the short date, then the time there and here (#475) where it has one.
 */
export function describeDue(
  task: Pick<TaskResponse, 'dueDate' | 'dueTime' | 'timeZone' | 'dueAt'>,
  today: string,
  words: DateWords,
  locale: string,
) {
  const date = [dueZone(task, words), shortDate(task.dueDate, today, locale)].filter(Boolean).join(' ')
  const time = describeDueTime(task, words, locale)
  return time ? `${date}, ${time}` : date
}

export type LocalTime = { date: string; time: string }

/** A moment on this device's own clock. */
function localTime(instant: Date): LocalTime {
  const pad = (value: number) => String(value).padStart(2, '0')
  return { date: todayIso(instant), time: `${pad(instant.getHours())}:${pad(instant.getMinutes())}` }
}

/**
 * A time zone as people name it: its city, "New York" for `America/New_York`, and UTC or GMT as
 * they are. The IANA name's last part is the city, in English in every language.
 */
export function zoneName(zone: string) {
  return zone.slice(zone.lastIndexOf('/') + 1).replaceAll('_', ' ')
}

/**
 * A time zone as the zone pickers on the website and in the app name it (#764): its city, then the
 * region it is listed under, "Tokyo (Asia)" for `Asia/Tokyo` and "Buenos Aires (America,
 * Argentina)" for `America/Argentina/Buenos_Aires`, and UTC as it is. The region tells apart
 * cities that share a name, and the list stays sorted by it. In English in every language, as
 * {@link zoneName} is.
 */
export function zonePickerName(zone: string) {
  const at = zone.lastIndexOf('/')
  const city = zone.slice(at + 1)
  const name = at < 0 ? city : `${city} (${zone.slice(0, at).replaceAll('/', ', ')})`
  return name.replaceAll('_', ' ')
}

/**
 * The zone this browser is in, which a time tied to a zone starts from (#476): UTC when the browser
 * names a fixed offset, such as `Etc/GMT-2` or `GMT+1`, which the backend refuses.
 */
export function browserZone() {
  return offerable(Intl.DateTimeFormat().resolvedOptions().timeZone)
}

/**
 * `zone` if a task can be tied to it, else UTC: a region's zone, `Area/City`, never a fixed offset
 * (`Etc/…`, `GMT+1`), which the backend refuses. Not checked against a list: lists and devices name
 * some zones differently, `Asia/Calcutta` and `Asia/Kolkata`, and the backend takes both.
 */
export function offerable(zone: string | null): string {
  if (zone === 'UTC' || (zone !== null && zone.includes('/') && !zone.startsWith('Etc/'))) {
    return zone
  }
  return 'UTC'
}

/**
 * The zones a task can be tied to, as the zone picker offers them (#476): the browser's own list,
 * without the `Etc/` zones, which are fixed offsets the backend refuses, and with `UTC`, which it
 * takes. `current` is added if the list lacks it, so a task's zone is always shown as it is.
 */
export function timeZones(current: string | null = null) {
  const zones = browserZones()
  return current && !zones.includes(current) ? [...zones, current].sort(byCodeUnit) : zones
}

/**
 * Zone ids in code-unit order, as the app's generated list has them (mobile/src/zones.ts), so the
 * website and the app offer zones in the same order. Zone ids are ASCII, so the order is the same
 * everywhere; a locale's collation would move a few with `-` or `_` in them.
 */
function byCodeUnit(a: string, b: string) {
  if (a === b) return 0
  return a < b ? -1 : 1
}

/** The browser's zones as offered, worked out once: they stay the same while a page is open. */
let offered: string[] | undefined

function browserZones() {
  if (!offered) {
    // Safari before 15.4 lacks the list; then the task's zone and UTC are all there is to offer.
    const listed = typeof Intl.supportedValuesOf === 'function'
    const known = listed ? Intl.supportedValuesOf('timeZone') : []
    // Browsers list UTC under no name, or as an Etc/ alias; it is offered by its own.
    const zones = known.filter((zone) => zone !== 'UTC' && offerable(zone) === zone)
    offered = [...zones, 'UTC'].sort(byCodeUnit)
  }
  return offered
}

/** Forgets the zones worked out, for a test that changes what the browser lists. */
export function forgetZones() {
  offered = undefined
}
