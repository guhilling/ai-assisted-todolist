/**
 * What a modal `<dialog>` on the board does, shared by the file preview and the week view's task
 * popup (#728): it opens modal where the browser can, puts the focus on what it names, closes on
 * Escape and on a press that begins and ends beside its content, and hands the focus back when it
 * goes -- to what opened it, or, where that is hidden or gone, to the nearest thing that can stand
 * in.
 */
import { useEffect, useLayoutEffect, useRef, type MouseEvent } from 'react'

type ModalDialogOptions = {
  /** Whether the dialog may close now; false keeps it open on Escape and on a press beside it. */
  mayClose?: () => boolean
  /** Where the focus goes when what opened the dialog is gone. */
  fallbackFocus?: () => void
}

/**
 * Where the focus goes back to: what opened the dialog, unless a closed menu hides it -- then that
 * menu's button, as for the row menu's Details -- or it is no longer on the page.
 */
function focusBack(opener: HTMLElement | null, fallback?: () => void) {
  const menu = opener?.closest('details:not([open])')
  const target = menu ? menu.querySelector<HTMLElement>('summary') : opener
  if (target?.isConnected) {
    target.focus()
  } else {
    fallback?.()
  }
}

export function useModalDialog<Focus extends HTMLElement = HTMLButtonElement>(
  onClose: () => void,
  { mayClose, fallbackFocus }: ModalDialogOptions = {},
) {
  const dialog = useRef<HTMLDialogElement>(null)
  /** What takes the focus as the dialog opens. */
  const firstFocus = useRef<Focus>(null)
  // Whether the press now ending began on the backdrop, and ended there: a selection begun inside
  // and let go beside the content, or the other way round, ends in a click on the backdrop too, and
  // must not close the dialog.
  const pressedOnBackdrop = useRef(false)
  const releasedOnBackdrop = useRef(false)
  // The latest of each, read when an event comes rather than when the dialog opened.
  const latest = useRef({ mayClose, fallbackFocus })
  useEffect(() => {
    latest.current = { mayClose, fallbackFocus }
  })

  // Modal where the browser can (jsdom cannot), then the focus where it is named; and back once
  // the dialog goes. Closed before the focus goes back: while it is modal, the board is inert and
  // cannot take it, and removing a dialog does not close it.
  useLayoutEffect(() => {
    // The body is no opener: a click on text leaves the focus there, and the fallback stands in.
    const active = document.activeElement
    const opener = active instanceof HTMLElement && active !== document.body ? active : null
    const element = dialog.current
    if (element && !element.open) {
      if (typeof element.showModal === 'function') {
        element.showModal()
      } else {
        element.setAttribute('open', '')
      }
    }
    firstFocus.current?.focus()
    return () => {
      if (element?.open && typeof element.close === 'function') {
        element.close()
      }
      focusBack(opener, latest.current.fallbackFocus)
    }
  }, [])

  // Escape, which a modal dialog reports as a cancel and would act on by closing itself.
  useEffect(() => {
    const element = dialog.current
    const onCancel = (event: Event) => {
      event.preventDefault()
      if (latest.current.mayClose?.() ?? true) {
        onClose()
      }
    }
    element?.addEventListener('cancel', onCancel)
    return () => element?.removeEventListener('cancel', onCancel)
  }, [onClose])

  /** The backdrop's handlers: the dialog fills the window, and its content stops the clicks that are not. */
  const backdrop = {
    onMouseDown: (event: MouseEvent) => {
      pressedOnBackdrop.current = event.target === event.currentTarget
      // Where it was pressed, until a release says otherwise.
      releasedOnBackdrop.current = pressedOnBackdrop.current
    },
    onMouseUp: (event: MouseEvent) => {
      releasedOnBackdrop.current = event.target === event.currentTarget
    },
    onClick: (event: MouseEvent) => {
      const beside = pressedOnBackdrop.current && releasedOnBackdrop.current
      if (event.target === event.currentTarget && beside && (latest.current.mayClose?.() ?? true)) {
        onClose()
      }
      pressedOnBackdrop.current = false
      releasedOnBackdrop.current = false
    },
  }

  return { dialog, firstFocus, backdrop }
}
