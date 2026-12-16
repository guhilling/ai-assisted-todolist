/**
 * A window as wide as a test needs for the board's view (#797): `boardView.ts` shows the week
 * where its media query matches, and the list elsewhere, as in jsdom, which has no `matchMedia`.
 */
import { act } from '@testing-library/react'
import { vi } from 'vitest'
import { WEEK_FITS } from '../boardView'

/**
 * Stubs `matchMedia` so the week fits, or does not, and returns `resize`, which moves the window
 * across the line as a browser would, telling whoever listens. Any other query answers as jsdom's
 * missing `matchMedia` did for `pointer.ts`, a coarse pointer, so the pickers a test meets stay
 * the same. Undone by `vi.unstubAllGlobals()`.
 */
export function windowWhereTheWeekFits(fits: boolean) {
  const listeners = new Set<() => void>()
  const week = {
    matches: fits,
    media: WEEK_FITS,
    addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
  }
  vi.stubGlobal('matchMedia', (query: string) =>
    query === WEEK_FITS
      ? week
      : {
          matches: query === '(pointer: coarse)',
          media: query,
          addEventListener: () => {},
          removeEventListener: () => {},
        },
  )
  return {
    resize(nowFits: boolean) {
      week.matches = nowFits
      act(() => listeners.forEach((listener) => listener()))
    },
  }
}
