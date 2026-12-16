/**
 * Which of the board's views shows (#728, #797): the week wherever three or more of its days fit,
 * the list elsewhere (Gunnar, #797). No one chooses, so nothing is remembered.
 *
 * The window's width decides, through a media query, rather than a measured element: the list is
 * at most 640 px wide, so it cannot tell whether the week would fit. Where the width cannot be
 * known, the list, which fits any.
 */
import { useEffect, useState } from 'react'

/** The board's views. */
export type BoardView = 'list' | 'week'

/**
 * The windows the week fits: three of its columns take 624 px (`weekLayout.ts`), the page's
 * gutters 2 × 16 px (`.app` in `App.css`), and 16 px more leave room for a scrollbar, which the
 * media query's width includes. So the week never shows fewer than three days.
 */
export const WEEK_FITS = '(min-width: 672px)'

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
    return () => query.removeEventListener('change', follow)
  }, [])
  return fits ? 'week' : 'list'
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
