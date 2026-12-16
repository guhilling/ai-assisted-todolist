/**
 * Which of the board's views shows (#728, #797): the week wherever three or more of its days fit,
 * the list elsewhere (Gunnar, #797). No one chooses, so nothing is remembered.
 *
 * The window's width decides, through a media query, rather than a measured element: the list is
 * at most 640 px wide, so it cannot tell whether the week would fit. Where the width cannot be
 * known, the list, which fits any.
 */
import { createContext, useContext, useEffect, useState } from 'react'

/** The board's views. */
export type BoardView = 'list' | 'week'

/**
 * The windows the week fits: three of its columns take 624 px (`weekLayout.ts`), the page's
 * gutters 2 × 16 px (`.app` in `App.css`), and 24 px more leave room for a scrollbar, 17 px on
 * Windows, which the media query's width includes. So the week never shows fewer than three days.
 */
export const WEEK_FITS = '(min-width: 680px)'

/** Whether the week fits the window now; false where the window cannot say. */
function weekFits() {
  return typeof window.matchMedia === 'function' && window.matchMedia(WEEK_FITS).matches
}

/** The view the window's width asks for, following it as the window is resized. */
export function useWidthsView(): BoardView {
  const [fits, setFits] = useState(weekFits)
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') {
      return
    }
    const query = window.matchMedia(WEEK_FITS)
    const follow = () => setFits(query.matches)
    query.addEventListener('change', follow)
    // The window may have crossed the line between the first render and now, with no event.
    follow()
    return () => query.removeEventListener('change', follow)
  }, [])
  return fits ? 'week' : 'list'
}

/**
 * How a part of the board keeps the view while it holds something typed: `hold` returns the
 * release. The board provides it; elsewhere, as in a component's own test, it holds nothing.
 */
export const ViewHold = createContext<() => () => void>(() => () => {})

/**
 * Keeps the board's view while `held`: an editor is open, whose text a change of view would throw
 * away, as a window resized across the line or a phone turned would (#797).
 */
export function useHoldView(held: boolean) {
  const hold = useContext(ViewHold)
  useEffect(() => (held ? hold() : undefined), [held, hold])
}

/**
 * Forgets the view this browser chose while there was a switch (#728), which nothing reads since
 * #797; storage may be unavailable, which is no error.
 */
export function forgetChosenView() {
  try {
    globalThis.localStorage?.removeItem('taskfest.boardView')
  } catch {
    // Then there is nothing stored to forget either.
  }
}
