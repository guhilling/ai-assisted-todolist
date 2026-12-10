import { VERSION_CHECK_MS } from './api'

/**
 * The promise's value, or null once the time is up -- never a wait without end: the start's check
 * of which releases the backend serves (#268), and the clearing of the reminders (#699).
 */
export function withinTime<T>(promise: Promise<T | null>, ms = VERSION_CHECK_MS): Promise<T | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), ms)
    void promise.then((value) => {
      clearTimeout(timer)
      resolve(value)
    })
  })
}
