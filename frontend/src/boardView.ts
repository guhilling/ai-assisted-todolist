/**
 * Which of the board's views this browser shows (#728): the list, the default, or the week.
 * Remembered per browser, like the language and the colour legend, so nothing goes to the server.
 */

/** The board's views. */
export type BoardView = 'list' | 'week'

/** Where the choice is remembered. */
const STORAGE_KEY = 'taskfest.boardView'

/** The view chosen in this browser, or the list; storage may be unavailable, which is no error. */
export function rememberedBoardView(): BoardView {
  try {
    return globalThis.localStorage?.getItem(STORAGE_KEY) === 'week' ? 'week' : 'list'
  } catch {
    return 'list'
  }
}

/** Remembers the view chosen, if storage allows. */
export function rememberBoardView(view: BoardView) {
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, view)
  } catch {
    // The list shows next time instead, which is no harm.
  }
}
