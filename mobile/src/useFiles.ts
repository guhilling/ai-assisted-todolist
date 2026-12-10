import { useCallback, useEffect, useRef, useState, type Dispatch, type MutableRefObject, type SetStateAction } from 'react'
import { Linking } from 'react-native'
import { AttachmentRefusedError, RequestFailedError, SignedOutError, type BoardTask, type Caller } from './api'
import { isImage, isLink } from './files'
import type { Form } from './form'
import type { SharedLink } from './incoming'
import { CameraRefusedError, type PickSource } from './pick'
import type { PreviewStore } from './previews'
import type { PickedFile } from './upload'
import { KeptBoardShownError, type BoardPart, type TaskChanges } from './useBoard'
import type { SessionPart } from './useSession'
import { attachmentLimits, checkFile, isWebAddress, type Attachment, type Messages, type Task, type TaskInput } from './web'

/** How long a link to a file is used again: minutes, where the backend signs it for an hour. */
const LINK_KEPT_MS = 5 * 60 * 1000

/**
 * The draft task an add form's files upload to while it is open (#381), kept beside the form rather
 * than in it: nothing here is shown, and an answer may arrive after the form has closed.
 */
type DraftUploads = {
  /** The draft, once started. */
  id?: number
  /** Whether the backend takes no drafts, or could not start one: the files then wait for Add. */
  unavailable?: boolean
  /** The files already on the draft. */
  uploaded: Map<PickedFile, Attachment>
  /** Whether Add made it a task, so closing the form leaves it. */
  added?: boolean
}

/** What the files need from outside the app: the app's own dependencies of these names. */
export type FilesDependencies = {
  /** A task's files (#274): links that show them, signed for a limited time, and removing one. */
  attachments?: {
    link(caller: Caller, taskId: Task['id'], attachmentId: Attachment['id'], thumbnail: boolean): Promise<string>
    remove(caller: Caller, taskId: Task['id'], attachmentId: Attachment['id']): Promise<void>
    /** Attaches a picked file to a task, reporting the upload's progress as a fraction (#274). */
    upload?(caller: Caller, taskId: Task['id'], file: PickedFile, onProgress: (fraction: number) => void): Promise<Attachment>
    /** Adds a link a share brought to a task (#414). */
    addLink?(caller: Caller, taskId: Task['id'], link: SharedLink): Promise<Attachment>
  }
  /** Picks a file to attach (#274); null when the user turned back. */
  pickFile?(source: PickSource): Promise<PickedFile | null>
  /**
   * Lets picked files go from the phone (#432) -- the pickers' copies in the app's cache, and the
   * JPEGs made of HEIC photos -- once no form holds them and no upload uses them.
   */
  forgetPicked?(files: PickedFile[]): Promise<void>
  /**
   * Files other than images, opened in the phone's own viewer, and the copies that takes forgotten
   * (#274); and a viewed image's original, handed to the share sheet to save (#586) -- no Download
   * where there is no `save`.
   */
  documents?: {
    open(url: string, fileName: string, contentType: string): Promise<void>
    forget(): Promise<void>
    save?(url: string, fileName: string, contentType: string): Promise<void>
  }
  changes: TaskChanges
  previews: PreviewStore
  now(): number
  /** The texts, in the user's language. */
  messages: Messages
}

/** What the files are handed of the rest of the app, each render: the form, and its ways to act. */
export type FilesApp = {
  /** The form open over the board, as of this render. */
  form: Form | null
  setForm: Dispatch<SetStateAction<Form | null>>
  /** The form open now, for an answer that arrives after it may have closed. */
  formNow: MutableRefObject<Form | null>
  /** Whether a form or the account sheet is open now: a file found then is not opened over it. */
  sheetOpen: MutableRefObject<boolean>
  /** Runs a change, counted as on its way until it is done. */
  sending<T>(change: () => Promise<T>): Promise<T>
  /** Says on the board why something did not work, or nothing. */
  setFailure(text: string | undefined): void
  /** Signs out, with everything else the app keeps for the session. */
  signOut(notice: 'sessionExpired'): Promise<void>
}

/**
 * A task's files (#735): uploads and how far they have got, the add form's drafts (#381), links
 * and previews, opening and removing a file, and the picked files held while a form uses them
 * (#432).
 *
 * It is handed the session, which it asks before acting on an answer that may have arrived after a
 * sign-out (#428), and the board, through which every change is sent and kept.
 */
export function useFiles(session: SessionPart, board: BoardPart, deps: FilesDependencies, app: FilesApp) {
  const { attachments: files, pickFile, forgetPicked, documents, changes, previews, now, messages } = deps
  const { sinceSignIn } = session
  const signedInCaller = session.caller
  const { caller, keep, setTasks, markBusy, refusedWhileKept, refuse, failed } = board
  const { form, setForm, formNow, sheetOpen, sending, setFailure, signOut } = app
  /** The image opened from a task, shown over everything (#274). */
  const [viewing, setViewing] = useState<{
    taskId: Task['id']
    attachmentId: Attachment['id']
    url: string
    fileName: string
    contentType: string
  } | null>(null)
  /**
   * The links to files asked for, each kept for a few minutes -- well inside the backend's signing
   * time, and by the phone's clock alone, so a phone whose clock is off does not keep a dead link --
   * so a preview does not ask on every render, and two asking at once share one request.
   */
  const links = useRef(new Map<string, { link: Promise<string>; until: number }>())
  /** The file uploading, to which task -- or the one being added -- and how far it has got (#274). */
  const [uploading, setUploading] = useState<{ taskId: Task['id'] | 'new'; name: string; fraction: number } | null>(null)
  /** The draft of each add form that has one, by the form's number (#381). */
  const draftUploads = useRef(new Map<string, DraftUploads>())
  /** Whether a file is on its way to a draft; one at a time, as the editor's uploads go. */
  const draftBusy = useRef(false)
  /** Raised when a draft's upload ends, so the next file waiting starts. */
  const [, setDraftTurn] = useState(0)
  /** Whether a draft is being started or a file put on it: Add waits, as it does for an upload. */
  const [draftWorking, setDraftWorking] = useState(false)
  /** Whether a file is being opened: a second tap meanwhile opens nothing more. */
  const opening = useRef(false)

  /**
   * Forgets every file of the session: the image open, the links asked for, and the copies opened
   * in the phone's viewer -- none of it is for whoever signs in next.
   */
  const forgetFiles = useCallback(() => {
    setViewing(null)
    links.current.clear()
    documents?.forget().catch((failure: unknown) => {
      console.warn('The opened files could not be forgotten', failure)
    })
  }, [documents])

  /**
   * The files picked that are still on the phone (#432), and how many uploads use each: one goes
   * once no form lists it and no upload uses it -- in the editor once its upload is over; while
   * adding a task once it is added, let go, cancelled, refused, or closed by a sign-out. A share's
   * files are the share's, and go with it.
   */
  const pickedHeld = useRef(new Set<PickedFile>())
  const inUse = useRef(new Map<PickedFile, number>())
  /** Raised when a file is picked or an upload lets its files go, so they are looked at again after the render. */
  const [, setFilesReleased] = useState(0)
  /** Keeps these files on the phone, whatever form holds them, until the function handed back is called. */
  const hold = (used: PickedFile[]) => {
    used.forEach((file) => inUse.current.set(file, (inUse.current.get(file) ?? 0) + 1))
    return () => {
      for (const file of used) {
        const count = inUse.current.get(file)! - 1
        if (count === 0) {
          inUse.current.delete(file)
        } else {
          inUse.current.set(file, count)
        }
      }
      setFilesReleased((count) => count + 1)
    }
  }
  /** Runs work that uses these files, which stay on the phone until it is done. */
  const using = async <T,>(used: PickedFile[], work: () => Promise<T>): Promise<T> => {
    const release = hold(used)
    try {
      return await work()
    } finally {
      release()
    }
  }
  useEffect(() => {
    const listed = form?.pending ?? []
    const unused = [...pickedHeld.current].filter((file) => !listed.includes(file) && !inUse.current.has(file))
    if (unused.length === 0) {
      return
    }
    unused.forEach((file) => pickedHeld.current.delete(file))
    forgetPicked?.(unused).catch((failure: unknown) => console.warn('The picked files could not be forgotten', failure))
  })

  /** The website's words for why a file was not attached, or null when it was no refusal. */
  const refusalText = (cause: unknown, fileName: string) =>
    cause instanceof AttachmentRefusedError ? messages.attachments.refusals[cause.refusal](fileName) : null

  /** Adds a file just attached to its task: on the board, in the editor and in the board kept. */
  const addFile = (taskId: Task['id'], attachment: Attachment) => {
    const withFile = (each: BoardTask): BoardTask =>
      each.id === taskId ? { ...each, attachments: [...(each.attachments ?? []), attachment] } : each
    setTasks((tasks) => tasks.map(withFile))
    keep((kept) => {
      const stored = kept.get(taskId)
      if (stored) {
        kept.set(taskId, withFile(stored))
      }
    })
    setForm((current) => (current?.task?.id === taskId ? { ...current, task: withFile(current.task) } : current))
  }

  /**
   * Says how far an upload has got, and null once it is done -- until its session ends: what shows
   * as uploading after a sign-out is the next account's, and is left to it (#428).
   */
  const uploadShown = (signedOut: () => boolean, taskId: Task['id'] | 'new', file: PickedFile) => (fraction: number | null) => {
    if (!signedOut()) {
      setUploading(fraction === null ? null : { taskId, name: file.name, fraction })
    }
  }

  /** Uploads a file to a task, saying how far it has got; resolves to why not, or null once attached. */
  const uploadTo = async (task: BoardTask, file: PickedFile, adding = false): Promise<string | null> => {
    const upload = files?.upload
    if (!upload) {
      return null
    }
    const taskId = adding ? 'new' : task.id
    const signedOut = sinceSignIn()
    const showUploading = uploadShown(signedOut, taskId, file)
    showUploading(0)
    try {
      const attachment = await using([file], () => sending(async () => upload(await caller(), task.id, file, showUploading)))
      // Answered after a sign-out: the task is the old account's, whatever board is shown (#428).
      if (!signedOut()) {
        addFile(task.id, attachment)
      }
      return null
    } catch (cause) {
      if (signedOut()) {
        return null
      }
      return attachFailure(cause, file.name, messages.attachments.uploadFailed(file.name))
    } finally {
      showUploading(null)
    }
  }

  /**
   * Why a file or a link (#414) was not attached, in the user's words: the board kept being shown,
   * the backend's refusal, or the fallback; '' when the failure was handled otherwise.
   */
  const attachFailure = async (cause: unknown, name: string, fallback: string): Promise<string> => {
    if (cause instanceof KeptBoardShownError) {
      refuse()
      return messages.offline.readOnly
    }
    return refusalText(cause, name) ?? (await failed(cause, fallback)) ?? ''
  }

  /**
   * Picks a file and attaches it (#274): at once to the task being edited, or, while adding one,
   * held until it exists -- refused at once, as the website's add row does, when the backend would
   * refuse it anyway.
   */
  const attach = async (source: PickSource) => {
    const task = form?.task
    if (!pickFile || (task && !markBusy(task, true))) {
      return
    }
    const sameForm = (current: Form | null) => current !== null && current.task?.id === task?.id
    const say = (failure: string | undefined) => setForm((current) => (sameForm(current) ? { ...current!, failure } : current))
    try {
      if (task && refusedWhileKept()) {
        say(messages.offline.readOnly)
        return
      }
      say(undefined)
      let file: PickedFile | null
      try {
        file = await pickFile(source)
      } catch (cause) {
        console.warn('No file could be picked', cause)
        say(cause instanceof CameraRefusedError ? messages.attachments.cameraRefused : messages.errors.uploadAttachment)
        return
      }
      if (!file) {
        return
      }
      // Kept on the phone from here until no form lists it and no upload uses it (#432), and looked
      // at after the next render, which this asks for: a form closed meanwhile changes no state.
      pickedHeld.current.add(file)
      setFilesReleased((count) => count + 1)
      if (task) {
        const failure = await uploadTo(task, file)
        if (failure) {
          // The editor may have been closed meanwhile: then the board says it.
          if (sameForm(formNow.current)) {
            say(failure)
          } else {
            setFailure(failure)
          }
        }
        return
      }
      const refusal = checkFile(file)
      if (refusal) {
        say(messages.attachments.refusals[refusal](file.name))
        return
      }
      const picked = file
      setForm((current) =>
        sameForm(current) && (current!.pending?.length ?? 0) + (current!.links?.length ?? 0) < attachmentLimits.perTask
          ? { ...current!, pending: [...(current!.pending ?? []), picked] }
          : current,
      )
    } finally {
      if (task) {
        markBusy(task, false)
      }
    }
  }

  /** Attaches the files picked while a task was added, now that it exists; says which could not be. */
  const attachPending = async (task: BoardTask, picked: PickedFile[], links: SharedLink[] = []) => {
    // What still waits after a sign-out is not sent: it would go as whoever signed in next (#428).
    const signedOut = sinceSignIn()
    const failures: string[] = []
    for (const file of picked) {
      if (signedOut()) {
        return
      }
      const failure = await uploadTo(task, file, true)
      if (failure) {
        failures.push(failure)
      }
    }
    for (const link of links) {
      if (signedOut()) {
        return
      }
      const failure = await addLinkTo(task, link)
      if (failure) {
        failures.push(failure)
      }
    }
    if (failures.length > 0 && !signedOut()) {
      setFailure(failures.join('\n'))
    }
  }

  /** Adds a link a share brought to its task (#414); resolves to why not, or null once added. */
  const addLinkTo = async (task: BoardTask, link: SharedLink): Promise<string | null> => {
    const add = files?.addLink
    if (!add) {
      return null
    }
    const name = link.title ?? link.url
    const signedOut = sinceSignIn()
    try {
      const attachment = await sending(async () => add(await caller(), task.id, link))
      // As for a file: answered after a sign-out, it is the old account's (#428).
      if (!signedOut()) {
        addFile(task.id, attachment)
      }
      return null
    } catch (cause) {
      if (signedOut()) {
        return null
      }
      return attachFailure(cause, name, messages.attachments.linkFailed(name))
    }
  }

  /** The draft of the add form with this number, made when first asked for. */
  const draftOf = (opened: string) => {
    let draft = draftUploads.current.get(opened)
    if (!draft) {
      draft = { uploaded: new Map() }
      draftUploads.current.set(opened, draft)
    }
    return draft
  }

  /** Discards a draft whose form closed without Add; one that cannot be is swept on the backend. */
  const discardDraft = (draft: DraftUploads) => {
    const id = draft.id
    if (id === undefined || draft.added || !changes.drafts) {
      return
    }
    void caller()
      .then((asWhom) => changes.drafts!.discard(asWhom, id))
      .catch((cause: unknown) => console.warn('The draft could not be discarded; the backend sweeps it', cause))
  }

  /** Takes a file let go in the form off its draft, where it had got to already. */
  const letGoFromDraft = (opened: string | undefined, file: PickedFile) => {
    const draft = opened === undefined ? undefined : draftUploads.current.get(opened)
    const attachment = draft?.uploaded.get(file)
    if (!draft || draft.id === undefined || !attachment || !files) {
      return
    }
    draft.uploaded.delete(file)
    const id = draft.id
    void caller()
      .then((asWhom) => files.remove(asWhom, id, attachment.id))
      .catch((cause: unknown) => console.warn('A file let go could not be taken off the draft', cause))
  }

  /**
   * Uploads one file of the add form with this number to its draft (#381), starting the draft
   * first; says in the form why a file could not go, and leaves it out.
   */
  const uploadToDraft = async (opened: string, file: PickedFile) => {
    const draft = draftOf(opened)
    const upload = files?.upload
    if (!changes.drafts || !upload) {
      return
    }
    const signedOut = sinceSignIn()
    // After a sign-out, the draft is the old account's: off the list, so nothing is done to it as
    // whoever signed in next; the backend sweeps it (#428).
    const dropped = () => {
      const gone = signedOut()
      if (gone) {
        draftUploads.current.delete(opened)
      }
      return gone
    }
    if (draft.id === undefined) {
      try {
        draft.id = await sending(async () => changes.drafts!.start(await caller()))
      } catch (cause) {
        // A backend from before drafts, or none to be had now: the files wait for Add.
        console.warn('No draft could be started; the files wait for Add', cause)
        draft.unavailable = true
        return
      }
      if (dropped()) {
        return
      }
      if (formNow.current?.opened !== opened) {
        // Off the list first: the clean-up after the next render would otherwise discard it again.
        draftUploads.current.delete(opened)
        discardDraft(draft)
        return
      }
    }
    const id = draft.id
    const showUploading = uploadShown(signedOut, 'new', file)
    showUploading(0)
    try {
      const attachment = await sending(async () => upload(await caller(), id, file, showUploading))
      if (dropped()) {
        return
      }
      draft.uploaded.set(file, attachment)
      // Let go while it went up: off the draft again.
      if (formNow.current?.opened !== opened || !formNow.current.pending?.includes(file)) {
        letGoFromDraft(opened, file)
      }
    } catch (cause) {
      if (dropped()) {
        return
      }
      const text = refusalText(cause, file.name) ?? (await failed(cause, messages.attachments.uploadFailed(file.name)))
      if (text === null) {
        // Nothing to say -- the board shown is not current, or the sign-in ended: the files wait
        // for Add, as before drafts, rather than vanish.
        draft.unavailable = true
        return
      }
      setForm((current) =>
        current?.opened === opened
          ? { ...current, pending: current.pending?.filter((each) => each !== file), failure: text || current.failure }
          : current,
      )
    } finally {
      showUploading(null)
    }
  }

  // An add form's files go up while it is open (#381): one at a time, each as soon as the last one
  // is up, to the form's draft.
  useEffect(() => {
    const opened = form?.opened
    if (opened === undefined || form?.task || !changes.drafts || !files?.upload || uploading || draftBusy.current) {
      return
    }
    const draft = draftOf(opened)
    const next = draft.unavailable ? undefined : form?.pending?.find((file) => !draft.uploaded.has(file))
    if (!next) {
      return
    }
    draftBusy.current = true
    // Kept on the phone from here, while the draft is started too: it may be let go meanwhile (#432).
    const release = hold([next])
    // After this render, not in it: the upload says how far it has got from its first step.
    queueMicrotask(() => {
      setDraftWorking(true)
      void uploadToDraft(opened, next).finally(() => {
        release()
        draftBusy.current = false
        setDraftWorking(false)
        setDraftTurn((turn) => turn + 1)
      })
    })
  })

  // Closed without Add -- cancelled, or closed by a sign-out -- its draft goes with its files. After
  // every render, as the form or an upload's end may have changed which drafts are left.
  useEffect(() => {
    for (const [opened, draft] of draftUploads.current) {
      if (opened !== form?.opened && !draftBusy.current) {
        draftUploads.current.delete(opened)
        discardDraft(draft)
      }
    }
  })

  /**
   * A link to a file or its thumbnail (#274): the one asked for in the last few minutes, and a new
   * one otherwise. Asked as whoever is signed in, kept board or not: showing a file changes nothing.
   */
  const fileLink = (taskId: Task['id'], attachmentId: Attachment['id'], thumbnail: boolean): Promise<string> => {
    const key = `${taskId}/${attachmentId}/${thumbnail}`
    const known = links.current.get(key)
    if (known && known.until > now()) {
      return known.link
    }
    const link = (async () => {
      if (!files) {
        throw new Error('This app cannot show files.')
      }
      return files.link(await signedInCaller(), taskId, attachmentId, thumbnail)
    })()
    links.current.set(key, { link, until: now() + LINK_KEPT_MS })
    // A failed ask is not kept: the next one asks again.
    link.catch(() => {
      if (links.current.get(key)?.link === link) {
        links.current.delete(key)
      }
    })
    return link
  }
  /**
   * Saves the image in the viewer (#586) from a link asked for now: the viewer's own may have
   * expired while it stayed open. A session found ended signs out, as opening a file does.
   */
  const saveViewed = async (file: { taskId: Task['id']; attachmentId: Attachment['id']; fileName: string; contentType: string }) => {
    try {
      const url = await fileLink(file.taskId, file.attachmentId, false)
      await documents?.save?.(url, file.fileName, file.contentType)
    } catch (cause) {
      if (cause instanceof SignedOutError) {
        await signOut('sessionExpired')
        return
      }
      throw cause
    }
  }
  const latestFileLink = useRef(fileLink)
  useEffect(() => {
    latestFileLink.current = fileLink
  })
  /**
   * Where a preview is shown from, with one identity for the app's lifetime, so a preview asks once
   * and not per render: its copy kept on the phone, which needs no connection (#397), or else its
   * link -- shown at once, and kept meanwhile for the next time.
   */
  const previewLink = useCallback(
    async (taskId: Task['id'], attachmentId: Attachment['id'], thumbnail: boolean) => {
      const kept = await previews.find(attachmentId, thumbnail).catch(() => null)
      if (kept) {
        return kept
      }
      const signedOut = sinceSignIn()
      const url = await latestFileLink.current(taskId, attachmentId, thumbnail)
      // A link that arrives after a sign-out is not kept: the previews went with that session.
      // Not kept, it is asked for again the next time: nothing worth a notice.
      if (!signedOut()) {
        previews.keep(attachmentId, thumbnail, url).catch(() => undefined)
      }
      return url
    },
    [previews, sinceSignIn],
  )

  /**
   * Opens a file: an image in the app's own viewer, anything else in the phone's. One at a time;
   * and once the link is there, only if the user is still where they asked -- signed in as then,
   * with no form or sheet opened meanwhile.
   *
   * A link that could not be had is not a change gone wrong: nothing is reloaded or refused for it.
   */
  const openFile = async (task: BoardTask, attachment: Attachment) => {
    // A link opens its own address in the browser (#414), and only a web address.
    if (isLink(attachment)) {
      if (attachment.url && isWebAddress(attachment.url)) {
        const signedOut = sinceSignIn()
        setFailure(undefined)
        await Linking.openURL(attachment.url).catch((cause) => {
          console.warn('A link could not be opened', cause)
          if (!signedOut()) {
            setFailure(messages.errors.openLink)
          }
        })
      }
      return
    }
    if (opening.current) {
      return
    }
    opening.current = true
    const signedOut = sinceSignIn()
    setFailure(undefined)
    try {
      const url = await fileLink(task.id, attachment.id, false)
      if (signedOut() || sheetOpen.current) {
        return
      }
      if (isImage(attachment)) {
        setViewing({
          taskId: task.id,
          attachmentId: attachment.id,
          url,
          fileName: attachment.fileName,
          contentType: attachment.contentType,
        })
      } else {
        await documents?.open(url, attachment.fileName, attachment.contentType)
      }
    } catch (cause) {
      // Found ended after a sign-out, the session is one that sign-out has ended already (#428).
      if (signedOut()) {
        return
      }
      if (cause instanceof SignedOutError) {
        await signOut('sessionExpired')
        return
      }
      console.warn('A file could not be opened', cause)
      setFailure(messages.errors.openAttachment)
    } finally {
      opening.current = false
    }
  }

  /** Removes a file from its task for good, on the board, in the editor and in the board kept. */
  const removeFile = async (task: BoardTask, attachment: Attachment) => {
    if (!files || !markBusy(task, true)) {
      return
    }
    if (refusedWhileKept()) {
      // The board's notice is hidden under the form: the form says it too.
      setForm((current) => (current?.task?.id === task.id ? { ...current, failure: messages.offline.readOnly } : current))
      markBusy(task, false)
      return
    }
    const without = (each: BoardTask): BoardTask =>
      each.id === task.id ? { ...each, attachments: each.attachments?.filter((kept) => kept.id !== attachment.id) } : each
    setForm((current) => (current?.task?.id === task.id ? { ...current, failure: undefined } : current))
    const signedOut = sinceSignIn()
    try {
      await sending(async () => files.remove(await caller(), task.id, attachment.id))
      // Answered after a sign-out: the board and the form shown are no longer the old account's (#428).
      if (signedOut()) {
        return
      }
      for (const thumbnail of [false, true]) {
        links.current.delete(`${task.id}/${attachment.id}/${thumbnail}`)
      }
      setTasks((tasks) => tasks.map(without))
      keep((kept) => {
        const stored = kept.get(task.id)
        if (stored) {
          kept.set(task.id, without(stored))
        }
      })
      setForm((current) => (current?.task?.id === task.id ? { ...current, task: without(current.task) } : current))
    } catch (cause) {
      if (signedOut()) {
        return
      }
      const text = await failed(cause, messages.errors.removeAttachment)
      if (text) {
        setForm((current) => (current?.task?.id === task.id ? { ...current, failure: text } : current))
      }
    } finally {
      markBusy(task, false)
    }
  }


  /** Whether a file is being opened: the app does not start over meanwhile. */
  const isOpening = useCallback(() => opening.current, [])

  /**
   * Adds the task of the add form with this number from its draft (#381), when it has one the
   * backend still holds: `created` is the task it became, or undefined. Swept while the form stood
   * open past the hour, the draft is let go, and the task is to be added the way it was before
   * drafts, its files uploaded again from the phone. A task the draft became is no 404 (#427); one
   * deleted elsewhere after a lost answer is, and is added again.
   *
   * `notOnDraft` says which of the form's files are not on the draft yet -- all of them, without
   * one. It asks the draft taken here, which a form closed while Add was on its way has dropped
   * from the list: asked again, its files would go up twice.
   */
  const addFromDraft = async (
    opened: string | undefined,
    input: TaskInput,
  ): Promise<{ created: BoardTask | undefined; notOnDraft: (pending: PickedFile[]) => PickedFile[] }> => {
    const draft = opened === undefined ? undefined : draftUploads.current.get(opened)
    const notOnDraft = (pending: PickedFile[]) => pending.filter((file) => !draft?.uploaded.has(file))
    if (!changes.drafts || draft?.id === undefined || draft.unavailable) {
      return { created: undefined, notOnDraft }
    }
    try {
      const created = await changes.drafts.add(await caller(), draft.id, input)
      // Made a task: closing the form leaves it.
      draft.added = true
      return { created, notOnDraft }
    } catch (cause) {
      if (!(cause instanceof RequestFailedError && cause.status === 404)) {
        throw cause
      }
      draft.unavailable = true
      draft.uploaded.clear()
      return { created: undefined, notOnDraft }
    }
  }

  /** Closes the image viewer. */
  const closeViewer = useCallback(() => setViewing(null), [])

  /** What is shown of a session's files once it has ended: no upload's progress (#428). */
  const forgetShown = useCallback(() => setUploading(null), [])

  return {
    viewing,
    closeViewer,
    uploading,
    draftWorking,
    forgetFiles,
    forgetShown,
    isOpening,
    hold,
    addFromDraft,
    attach,
    attachPending,
    letGoFromDraft,
    openFile,
    removeFile,
    saveViewed,
    previewLink,
  }
}
