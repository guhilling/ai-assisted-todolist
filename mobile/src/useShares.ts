import { useCallback, useEffect, useRef, useState, type Dispatch, type MutableRefObject, type SetStateAction } from 'react'
import type { Form } from './form'
import type { SharedDraft } from './incoming'
import type { PickedFile } from './upload'
import type { Messages } from './web'

/** What the shares need from outside the app: the app's own dependencies of these names. */
export type SharesDependencies = {
  /**
   * What another app shared (#355): taken once, as a task to add, and its copies of the files
   * forgotten once that is done with. None, and the app is offered nothing. Told when a share's
   * form is closed, so the platform keeps the share until then, for an app ended before (#432).
   */
  incoming?: { take(): Promise<SharedDraft | null>; forget(files: PickedFile[]): Promise<void>; settle?(draft: SharedDraft): void }
  messages: Messages
}

/** What the shares ask of the rest of the app: its form, and whether a share may open one now. */
export type SharesApp = {
  form: Form | null
  setForm: Dispatch<SetStateAction<Form | null>>
  /** The form open now, for a task added after its form may have closed. */
  formNow: MutableRefObject<Form | null>
  /**
   * Whether the board can take a share: current, and nothing else open over it -- not signed out,
   * nor the kept board, which takes no change (#272), nor the account sheet or a file. A form open
   * is the part's own to see.
   */
  canOpen: boolean
}

/**
 * What other apps shared (#355, #735): taken at the start and on every return to the foreground,
 * opened as "Add a task" once the board can take it, oldest first, and its copies of the files
 * let go once its form is done with (#432). Not the session's: a share waits through a sign-in.
 */
export function useShares({ incoming, messages }: SharesDependencies, { form, setForm, formNow, canOpen }: SharesApp) {
  /** What other apps shared, oldest first, each waiting until the board can take it. */
  const [shares, setShares] = useState<{ draft: SharedDraft; number: number }[]>([])
  /** Takes what another app shared, if anything, to show once the board can take it. */
  const take = useRef<() => void>(() => undefined)
  const sharesTaken = useRef(0)
  /**
   * The shares taken and not done with yet, by their files: the platform keeps each until its form
   * is closed (#432), so an app ended while it waits, or while its form is open, finds it again.
   */
  const sharesKept = useRef(new Map<PickedFile[], SharedDraft>())
  useEffect(() => {
    take.current = () => {
      incoming
        ?.take()
        .then((draft) => {
          if (draft) {
            const number = ++sharesTaken.current
            sharesKept.current.set(draft.files, draft)
            setShares((waiting) => [...waiting, { draft, number }])
          }
        })
        .catch((failure: unknown) => console.warn('What was shared could not be read', failure))
    }
    // At the start: a share may be what started the app.
    take.current()
  }, [incoming])
  /** Takes what another app shared: a share brings the app to the foreground. The same every render. */
  const takeShare = useCallback(() => take.current(), [])

  /**
   * The copies of a share's files go once its form is closed -- added, cancelled, or closed by a
   * sign-out -- and none of them is uploading any more: a form closed while its task is added does
   * not take the files from under the upload.
   */
  const sharesShown = useRef(new Set<PickedFile[]>())
  const sharesSaving = useRef(new Set<PickedFile[]>())
  const forgetShare = useCallback(
    (files: PickedFile[]) => {
      if (sharesSaving.current.has(files) || !sharesShown.current.delete(files)) {
        return
      }
      incoming?.forget(files).catch((failure: unknown) => console.warn('The shared files could not be forgotten', failure))
      const draft = sharesKept.current.get(files)
      if (draft) {
        sharesKept.current.delete(files)
        incoming?.settle?.(draft)
      }
    },
    [incoming],
  )
  useEffect(() => {
    for (const files of sharesShown.current) {
      if (files !== form?.shared) {
        forgetShare(files)
      }
    }
    if (form?.shared) {
      sharesShown.current.add(form.shared)
    }
  }, [form, forgetShare])

  /**
   * Holds the share a form brought while its task is added, and hands back what lets it go: closed
   * meanwhile, its copies go then; still open, they go with the form.
   */
  const holdShare = useCallback(
    (started: Form | null) => {
      const shared = started?.shared
      if (!shared) {
        return () => undefined
      }
      sharesSaving.current.add(shared)
      return () => {
        sharesSaving.current.delete(shared)
        if (formNow.current?.shared !== shared) {
          forgetShare(shared)
        }
      }
    },
    [forgetShare, formNow],
  )

  // A share opens "Add a task" once the board can take it, and no form is open, whatever it holds.
  // Set while rendering, as React has state
  // adjusted to other state, rather than in an effect that would render the board once more
  // without it.
  const [next] = shares
  if (next && canOpen && !form) {
    const { draft: share, number } = next
    const refused = share.refused
      .map((each) =>
        each.refusal === 'UNREADABLE'
          ? messages.attachments.unreadable(each.name)
          : messages.attachments.refusals[each.refusal](each.name),
      )
      .join('\n')
    setForm({
      description: share.description,
      pending: share.files,
      shared: share.files,
      links: share.links,
      share: number,
      opened: `share-${number}`,
      failure: refused || undefined,
    })
    setShares((waiting) => waiting.slice(1))
  }

  return { takeShare, holdShare }
}
