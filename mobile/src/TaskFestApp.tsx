import { StatusBar } from 'expo-status-bar'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ActivityIndicator, AppState, Image, Linking, Platform, Pressable, Text, useColorScheme, View } from 'react-native'
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context'
import { AttachmentRefusedError, RequestFailedError, SignedOutError, TimedOutError, VERSION_CHECK_MS, type BoardTask, type Caller } from './api'
import { FileViewer } from './Attachments'
import { isImage, isLink } from './files'
import type { SharedDraft, SharedLink } from './incoming'
import { CameraRefusedError, type PickSource } from './pick'
import type { PickedFile } from './upload'
import { AccountScreen } from './AccountScreen'
import { isTooOld } from './appVersion'
import { isChangeable } from './board'
import type { AppleProvider } from './apple'
import { AppleButton } from './AppleButton'
import type { GoogleProvider } from './google'
import { BoardBoundary } from './BoardBoundary'
import { BoardScreen } from './BoardScreen'
import type { KeptBoardStore } from './keptBoard'
import { noPreviews, type PreviewStore } from './previews'
import { AboutLink, LegalLinks } from './LegalLinks'
import type { ExactAlarmOffer, ReminderScheduler } from './notifications'
import type { Push, PushToken } from './push'
import { remindersFor } from './reminders'
import { hasEnded, type Session } from './session'
import { appSessionFrom, currentSession, type SessionStore, type Tokens, type Trade } from './staySignedIn'
import { Sheet } from './Sheet'
import { stylesFor, type Styles } from './styles'
import { TaskForm, type TaskValues } from './TaskForm'
import { dark, light } from './theme'
import type { Variant } from './variants'
import {
  attachmentLimits,
  catalogues,
  checkFile,
  googleSignInButton,
  isWebAddress,
  localeOf,
  NotDatedBackError,
  REQUESTS_AT_ONCE,
  settledInTurn,
  todayIso,
  type Attachment,
  type CurrentUser,
  type Language,
  type Messages,
  type Task,
  type TaskInput,
} from './web'

/** How the app changes tasks on the backend (#271), each as the signed-in user. */
export type TaskChanges = {
  create(caller: Caller, input: TaskInput): Promise<BoardTask>
  update(caller: Caller, task: Task): Promise<BoardTask>
  remove(caller: Caller, task: Task): Promise<void>
  /**
   * Puts a deleted task back; it returns with a new id. Created but not dated back to its own day,
   * it rejects with a `NotDatedBackError` carrying the task, which exists and is shown (#426).
   */
  restore(caller: Caller, task: Task, today: string): Promise<BoardTask>
  /**
   * Draft tasks (#381), which the add form's files upload to while it is open. Left out, or
   * refused by a backend from before them, the files wait for Add.
   */
  drafts?: {
    start(caller: Caller): Promise<number>
    add(caller: Caller, draftId: number, input: TaskInput): Promise<BoardTask>
    discard(caller: Caller, draftId: number): Promise<void>
  }
}

/** What the app needs from outside itself, handed in so tests can stand in for each. */
export type Dependencies = {
  sessions: SessionStore
  provider: { signIn(): Promise<Tokens | null> }
  /** Google's sign-in (#280), where the variant has it. */
  google?: GoogleProvider
  /** Sign in with Apple (#281), where it is offered: on iOS, where the variant has it (`appleSignInFor`). */
  apple?: AppleProvider
  /**
   * The backend's app sessions (#281): every sign-in's ID token is traded for one, and ending one
   * is how the app signs out.
   */
  appSessions: { start: Trade; end(token: string): Promise<void> }
  fetchTasks(caller: Caller): Promise<BoardTask[]>
  /** Who is signed in (#731): their name and picture, for the board's avatar. */
  fetchCurrentUser(caller: Caller): Promise<CurrentUser>
  changes: TaskChanges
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
  /** Deletes the signed-in user's account with everything in it (#275). */
  deleteAccount(caller: Caller, appleAuthorizationCode?: string): Promise<void>
  /** The last board loaded, kept on the phone to be read without a connection (#272). */
  keptBoard: KeptBoardStore
  /** The files' previews, kept on the phone to be shown without a connection too (#397); none, and each is loaded every time. */
  previews?: PreviewStore
  /** The due-day reminders on the phone, and the permission they need (#273). */
  reminders: ReminderScheduler
  /** The offer to bring them on time with exact alarms, on Android (#665); none, and it is never made. */
  exactAlarms?: ExactAlarmOffer
  /**
   * Push (#277): registering the phone with the backend, and hearing of a push that arrived or was
   * tapped. Used only where the variant has push; none, and there is none.
   */
  push?: Push
  /** Whether the board's colours were explained on this phone already (#335); none, and they never are. */
  legend?: { seen(): Promise<boolean>; dismiss(): Promise<void> }
  /**
   * What another app shared (#355): taken once, as a task to add, and its copies of the files
   * forgotten once that is done with. None, and the app is offered nothing. Told when a share's
   * form is closed, so the platform keeps the share until then, for an app ended before (#432).
   */
  incoming?: { take(): Promise<SharedDraft | null>; forget(files: PickedFile[]): Promise<void>; settle?(draft: SharedDraft): void }
  /**
   * Drops the time zone the JavaScript engine cached, so `Date` and the phone's zone are read anew
   * (#526); none, and a change of zone is seen only after a restart.
   */
  resetTimeZone?(): void
  /** The oldest app release the backend serves (#268). */
  fetchMinimumAppVersion(): Promise<string>
  /** This build's release: the tag's, or 0.0.0 from a branch. */
  appVersion: string
  now(): number
}

/**
 * How close together a tapped push and the return to the foreground it brings count as one (#277):
 * the phone tells of both, in either order, within moments.
 */
const TAP_PAIR_MS = 2000

/** How long a link to a file is used again: minutes, where the backend signs it for an hour. */
const LINK_KEPT_MS = 5 * 60 * 1000

/** The form over the board: adding a task, or editing one. */
type Form = {
  task?: BoardTask
  failure?: string
  /** Files picked while adding a task, attached once it exists (#274). */
  pending?: PickedFile[]
  /** The description a share brought, to add a task with (#355). */
  description?: string
  /** The files a share brought, all of them, forgotten once the form closes (#355). */
  shared?: PickedFile[]
  /** The links a share brought, added once the task exists (#414). */
  links?: SharedLink[]
  /**
   * Which share this is, counted: the form's key, so that a share opened straight after another
   * one closes is a new form, not the last one's with its text (#355).
   */
  share?: number
  /** Which add form this is -- `add-<n>`, or `share-<n>` for a share's -- what its draft belongs to (#381). */
  opened?: string
}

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

/** The promise's value, or null once the time is up -- never a wait without end. */
function withinTime<T>(promise: Promise<T | null>, ms = VERSION_CHECK_MS): Promise<T | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), ms)
    void promise.then((value) => {
      clearTimeout(timer)
      resolve(value)
    })
  })
}

/**
 * How long clearing the reminders is waited for before the app goes on (#699): on a freshly booted
 * iOS simulator the notifications once never answered, and the start stayed on its spinner. It
 * takes some 50 ms when they do. Gone on, the clearing still finishes when they answer, before any
 * reminders scheduled after it: the reminders' requests take turns (`notifications.ts`).
 */
const CLEARING_REMINDERS_MS = 3000

/** A change asked for while the board shown may not be current: refused, not sent (#272). */
class KeptBoardShownError extends Error {
  constructor() {
    super('The board shown may not be current.')
    this.name = 'KeptBoardShownError'
  }
}

/** Why the sign-in is shown, when there is something to say about it. */
type SignedOutNotice = 'sessionExpired' | 'signInFailed' | 'accountDeleted'

/** The account sheet over the board: whether a delete is on its way, or what went wrong with the last. */
type Account = { deleting?: boolean; failure?: string }

type State =
  | { kind: 'starting' }
  | { kind: 'signedOut'; notice?: SignedOutNotice }
  | { kind: 'loading' }
  | {
      kind: 'board'
      tasks: BoardTask[]
      email: string | null
      /** When the board shown was loaded, in milliseconds since the epoch. */
      loadedAt: number
      /**
       * Set while it may not be current (#272): the board kept on the phone, shown while the
       * current one is `loading`, or after a load `failed`. Nothing on it can be changed then.
       */
      kept?: 'loading' | 'failed'
    }
  | { kind: 'failed' }
  | { kind: 'tooOld' }

/**
 * The app, from sign-in to the board (#267, #271), in the user's language, in the website's colours
 * and the website's order.
 *
 * It opens on the board when a session is kept on the phone and still good; otherwise on the
 * variant's sign-in. A board the backend refuses to serve (401) ends the session and says so, as
 * the website does when its cookie has expired, and so does a change it refuses for that reason.
 *
 * Changes behave as on the website: a tick shows at once and is taken back if the backend refuses
 * it; an add or an edit waits for the backend, keeping the form open until it agreed; a delete
 * goes at once, with an offer to undo it.
 *
 * Signing out forgets the session on the phone and nothing more, as the website's sign-out leaves
 * the provider's own session alone (#275): signing in again may not ask for a password.
 */
export function TaskFestApp({
  variant,
  language,
  dependencies,
}: {
  variant: Variant
  language: Language
  dependencies: Dependencies
}) {
  const {
    sessions,
    provider,
    google,
    apple,
    appSessions,
    fetchTasks,
    fetchCurrentUser,
    fetchMinimumAppVersion,
    appVersion,
    now,
    changes,
    attachments: files,
    pickFile,
    forgetPicked,
    documents,
    deleteAccount,
    keptBoard,
    previews = noPreviews,
    reminders,
    exactAlarms,
    push: pushIfAny,
    legend,
    incoming,
    resetTimeZone,
  } = dependencies
  /** Push, where the variant has it (#277) -- decided here alone: dev has none, whatever it is handed. */
  const push = variant.push ? pushIfAny : undefined
  const messages = catalogues[language]
  const darkMode = useColorScheme() === 'dark'
  const theme = darkMode ? dark : light
  const styles = useMemo(() => stylesFor(theme), [theme])
  const [state, setState] = useState<State>({ kind: 'starting' })
  const [form, setForm] = useState<Form | null>(null)
  const [account, setAccount] = useState<Account | null>(null)
  const [failure, setFailure] = useState<string>()
  /** The image opened from a task, shown over everything (#274). */
  const [viewing, setViewing] = useState<{
    taskId: Task['id']
    attachmentId: Attachment['id']
    url: string
    fileName: string
    contentType: string
  } | null>(null)
  /** What other apps shared, oldest first, each waiting until the board can take it (#355). */
  const [shares, setShares] = useState<{ draft: SharedDraft; number: number }[]>([])
  /**
   * The links to files asked for, each kept for a few minutes -- well inside the backend's signing
   * time, and by the phone's clock alone, so a phone whose clock is off does not keep a dead link --
   * so a preview does not ask on every render, and two asking at once share one request.
   */
  const links = useRef(new Map<string, { link: Promise<string>; until: number }>())
  /** The file uploading, to which task -- or the one being added -- and how far it has got (#274). */
  const [uploading, setUploading] = useState<{ taskId: Task['id'] | 'new'; name: string; fraction: number } | null>(null)
  /** The form open now, for an answer that arrives after it may have closed. */
  const formNow = useRef<Form | null>(null)
  useEffect(() => {
    formNow.current = form
  }, [form])
  /** How many add forms the Add button has opened: each one's number, for its draft (#381). */
  const addsOpened = useRef(0)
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
  /** Whether a change was refused because the board shown may not be current (#272), until it is. */
  const [refused, setRefused] = useState(false)
  /** Whether the reminders may be offered (#273): they may be asked for, and the offer was not answered. */
  const [offerReminders, setOfferReminders] = useState(false)
  /** Whether exact alarms may be offered (#665): the reminders are on, they are not, and it was not answered. */
  const [offerExact, setOfferExact] = useState(false)
  /** Set once it is answered: a look begun before the answer, and ending after it, then offers nothing. */
  const exactAnswered = useRef(false)
  /** Whether the board's colours still need explaining (#335): until dismissed once on this phone. */
  const [explainColours, setExplainColours] = useState(false)
  /** Whether this phone can sign in with Apple (#281), asked once: Apple's button shows only then. */
  const [appleAvailable, setAppleAvailable] = useState(false)
  useEffect(() => {
    let current = true
    void apple?.available().then((available) => current && setAppleAvailable(available))
    return () => {
      current = false
    }
  }, [apple])
  useEffect(() => {
    let current = true
    legend
      ?.seen()
      .then((seen) => current && setExplainColours(!seen))
      .catch((failure: unknown) => console.warn('Whether the colours were explained could not be read', failure))
    return () => {
      current = false
    }
  }, [legend])
  /** The state as of the last render, for the changes that check it once their await is over. */
  const shown = useRef<State>(state)
  useEffect(() => {
    shown.current = state
  }, [state])
  /**
   * The backend's view of the board -- what it last sent or agreed to, and for whom -- which is
   * what the phone keeps (#272): never a tick it has not answered yet. Gone with the sign-out.
   */
  const agreed = useRef<{ account: string; loadedAt: number; tasks: Map<number, BoardTask> } | null>(null)
  /** What was just deleted and can be put back; the key starts a new countdown for each delete. */
  const [deleted, setDeleted] = useState<{ tasks: BoardTask[]; key: number } | null>(null)
  /** The same, read by undo, which a quick second tap must find already taken. */
  const undoable = useRef<BoardTask[] | null>(null)
  const deletes = useRef(0)
  /** The tasks whose change is on its way: each is sent one change at a time. */
  const [busy, setBusy] = useState<ReadonlySet<number>>(new Set())
  const busyIds = useRef(new Set<number>())
  /** Changes on their way, and whether a form or the account sheet is open: the foreground start waits for neither. */
  const inFlight = useRef(0)
  const sheetOpen = useRef(false)
  useEffect(() => {
    sheetOpen.current = form !== null || account !== null
  }, [form, account])
  /** A sign-in in the browser: coming back from it is a return to the foreground, not a reason to start over. */
  const signingIn = useRef(false)
  /** Raised by every sign-out, so a start or a load begun before one does not sign back in after it. */
  /** Who the backend says is signed in, for the board's avatar (#731); null until it has said. */
  const [user, setUser] = useState<CurrentUser | null>(null)

  const signOuts = useRef(0)
  /** The sign-outs under way: whatever begins during one belongs to the session it ends. */
  const signingOut = useRef(0)
  /**
   * Notes the sign-in now, and hands back whether it has ended since: whatever arrives after a
   * sign-out -- an answer, a failure, the next step -- is the old session's, and is dropped, as the
   * next account may be signed in by then (#428). Begun while a sign-out is under way, it has ended
   * already. The one way every start, load, change and file checks it.
   */
  const sinceSignIn = useCallback(() => {
    const at = signingOut.current > 0 ? -1 : signOuts.current
    return () => signOuts.current !== at
  }, [])
  /**
   * The lookup of the kept session under way, shared -- or what stands in for one: while the app
   * signs out, the sign-out's own forgetting of the session, which hands out none; while it signs
   * in, the session being saved.
   */
  const lookup = useRef<Promise<Session | null> | null>(null)
  /**
   * The start forgetting the board of a session that ran out, while it does: a sign-in begun
   * meanwhile waits for it, or its board and reminders would be forgotten with the old ones (#634).
   */
  const forgettingBoard = useRef<Promise<void> | null>(null)

  const sessionNow = useCallback(() => {
    if (!lookup.current) {
      const looking: Promise<Session | null> = currentSession(sessions, now()).finally(() => {
        // A sign-out may have taken its place meanwhile (#428): that one stays until it is done.
        if (lookup.current === looking) {
          lookup.current = null
        }
      })
      lookup.current = looking
    }
    return lookup.current
  }, [now, sessions])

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

  /** Has Google's SDK forget the account too, so the next sign-in asks which one. Never waited for. */
  const signOutOfGoogle = useCallback(() => {
    google?.signOut().catch((failure: unknown) => {
      console.warn('Google could not be signed out of', failure)
    })
  }, [google])

  /**
   * Forgets the session on the phone and everything shown for it, and goes back to the sign-in.
   * The one way out: whatever the app keeps for a signed-in user goes here.
   *
   * A lookup under way is waited for first; and a start, a load or a change begun before the
   * sign-out finds it counted and gives up.
   */
  const signOut = useCallback(
    async (notice?: SignedOutNotice) => {
      signOuts.current += 1
      signingOut.current += 1
      try {
        // Before anything is awaited: a change answered meanwhile must not keep the board again,
        // and a file downloaded meanwhile must find its session gone, neither shown nor kept.
        agreed.current = null
        forgetFiles()
        // Whoever was signed in is no longer: the next account's avatar starts from its own email.
        setUser(null)
        // The keychain is cleared after the lookup under way, and stands in for one until it is: a
        // session asked for meanwhile is none, rather than one read from the keychain being
        // cleared (#428).
        const forgetting = (lookup.current ?? Promise.resolve(null))
          .catch(() => null)
          .then(async () => {
            const kept = await sessions.load().catch(() => null)
            await sessions.clear().catch((failure: unknown) => {
              // The screen signs out regardless; the next start finds the session again, at worst.
              console.warn('The kept session could not be forgotten', failure)
            })
            return kept
          })
        const forgotten: Promise<Session | null> = forgetting
          .then(() => null)
          .finally(() => {
            if (lookup.current === forgotten) {
              lookup.current = null
            }
          })
        lookup.current = forgotten
        const kept = await forgetting
        // Google's SDK remembers the account too; forgotten, the next sign-in asks which one. Not
        // waited for: a native call that never answers must not keep the board on the screen.
        if (kept?.via === 'google') {
          signOutOfGoogle()
        }
        // The app session ends at the backend too (#281), unless the backend has ended it already:
        // refused, or gone with the account. Not waited for either: offline, the phone forgets it
        // all the same, and the backend ends it at the latest when its thirty days are over.
        if (kept && notice !== 'sessionExpired' && notice !== 'accountDeleted') {
          appSessions.end(kept.token).catch((failure: unknown) => {
            console.warn('The app session could not be ended at the backend', failure)
          })
        }
        await keptBoard.clear().catch((failure: unknown) => {
          // Never shown to anyone else regardless: it names its account.
          console.warn('The kept board could not be forgotten', failure)
        })
        await previews.clear().catch((failure: unknown) => {
          console.warn('The kept previews could not be forgotten', failure)
        })
        // No reminder outlives the session it was scheduled for -- waited for only so long (#699).
        await withinTime(
          reminders.replace([]).then(
            () => null,
            (failure: unknown) => {
              console.warn('The reminders could not be cleared', failure)
              return null
            },
          ),
          CLEARING_REMINDERS_MS,
        )
        setOfferReminders(false)
        setOfferExact(false)
        // An upload's own end no longer clears it once its session has ended.
        setUploading(null)
        setForm(null)
        setAccount(null)
        undoable.current = null
        setDeleted(null)
        setFailure(undefined)
        setRefused(false)
        setState({ kind: 'signedOut', notice })
      } finally {
        signingOut.current -= 1
      }
    },
    [appSessions, forgetFiles, keptBoard, previews, reminders, sessions, signOutOfGoogle],
  )

  /** Keeps the backend's view of the board on the phone, after applying what it just agreed to. */
  const keep = useCallback(
    (change?: (tasks: Map<number, BoardTask>) => void) => {
      const view = agreed.current
      if (!view) {
        return
      }
      change?.(view.tasks)
      // "As of" the load: every task the backend has not answered for since is that old.
      const tasks = [...view.tasks.values()]
      keptBoard.save({ account: view.account, savedAt: view.loadedAt, tasks }).catch((failure: unknown) => {
        console.warn('The board could not be kept', failure)
      })
      // Its previews with it: those of files no longer on it go (#397).
      previews.retain(tasks.flatMap((task) => (task.attachments ?? []).map((attachment) => attachment.id))).catch((failure: unknown) => {
        console.warn('The kept previews could not be tidied', failure)
      })
      // The reminders follow the same view, so a task completed or moved never reminds (#273).
      reminders.replace(remindersFor(tasks, now(), messages)).catch((failure: unknown) => {
        console.warn('The reminders could not be scheduled', failure)
      })
    },
    [keptBoard, messages, now, previews, reminders],
  )

  /**
   * The board kept on the phone, shown at once while the current one loads -- if the kept session
   * is its account's, and still good. A board already shown stays.
   */
  const showKept = useCallback(async () => {
    // Only at a fresh start: back in the foreground, the board shown is newer than the kept one.
    if (shown.current.kind !== 'starting') {
      return
    }
    const [board, stored] = await Promise.all([
      keptBoard.load().catch(() => null),
      sessions.load().catch(() => null),
    ])
    if (!board || !stored || hasEnded(stored, now()) || stored.email !== board.account) {
      return
    }
    setState((current) =>
      current.kind === 'starting'
        ? { kind: 'board', tasks: board.tasks, email: board.account, loadedAt: board.savedAt, kept: 'loading' }
        : current,
    )
  }, [keptBoard, now, sessions])

  /** Offers the reminders while they may be asked for and the offer has not been answered (#273). */
  const offerIfAsked = useCallback(async () => {
    const signedOut = sinceSignIn()
    let offer: boolean
    try {
      offer = (await reminders.permission()) === 'undetermined' && !(await reminders.answered())
    } catch {
      offer = false
    }
    // An answer arriving after a sign-out is the old session's, and the sign-out has reset it.
    if (!signedOut()) {
      setOfferReminders(offer)
    }
  }, [reminders, sinceSignIn])

  /** Offers exact alarms while the reminders are on and may come late, until answered (#665). */
  const offerExactIfWanted = useCallback(async () => {
    const signedOut = sinceSignIn()
    let offer: boolean
    try {
      offer = !!exactAlarms && (await reminders.permission()) === 'granted' && (await exactAlarms.wanted())
    } catch {
      offer = false
    }
    if (!signedOut() && !exactAnswered.current) {
      setOfferExact(offer)
    }
  }, [exactAlarms, reminders, sinceSignIn])

  /**
   * Registers this phone for the session's pushes (#277), with the token handed in or the
   * platform's. Never waited for, and never in the way: a phone not registered gets no pushes.
   */
  const registerForPush = useCallback(
    (session: Session, token?: PushToken) => {
      if (!push) {
        return
      }
      const caller = { baseUrl: variant.apiBaseUrl, token: session.token }
      const registering = token ? push.register(caller, token) : push.register(caller)
      registering.catch((failure: unknown) => {
        console.warn('This phone could not be registered for push', failure)
      })
    },
    [push, variant.apiBaseUrl],
  )

  /** A load that did not work: a board shown stays, marked as possibly out of date. */
  const loadFailed = useCallback(
    () => setState((current) => (current.kind === 'board' ? { ...current, kept: 'failed' } : { kind: 'failed' })),
    [],
  )

  /**
   * Counted up by every start and every load: of those that overlap -- the app back in the
   * foreground twice, say -- only the latest one asked for decides the board and the board kept,
   * whichever answers last (#432).
   */
  const loads = useRef(0)
  /** Notes a start or a load now, and hands back whether another has begun since. */
  const sinceLoad = useCallback(() => {
    const at = (loads.current += 1)
    return () => loads.current !== at
  }, [])

  const showBoard = useCallback(
    async (session: Session) => {
      const signedOut = sinceSignIn()
      const superseded = sinceLoad()
      // A board already shown stays while it loads anew, and with it any form open over it.
      setState((current) => (current.kind === 'board' ? current : { kind: 'loading' }))
      try {
        const tasks = await fetchTasks({ baseUrl: variant.apiBaseUrl, token: session.token })
        if (!signedOut() && !superseded()) {
          const email = session.email
          const loadedAt = now()
          setState({ kind: 'board', tasks, email, loadedAt })
          // A change refused because the board was not current is moot once it is.
          setRefused(false)
          agreed.current = email ? { account: email, loadedAt, tasks: new Map(tasks.map((task) => [task.id, task])) } : null
          keep()
          void offerIfAsked()
          void offerExactIfWanted()
          // At every load, which sends only what the backend does not know yet: a new session's
          // registration, after every sign-in, or a new token (#277).
          registerForPush(session)
          // Who it is, for the avatar (#731), at every load, as the website asks at every visit:
          // the board does not wait for it, and without it the avatar shows the email's initials.
          fetchCurrentUser({ baseUrl: variant.apiBaseUrl, token: session.token }).then(
            (who) => signedOut() || superseded() || setUser(who),
            () => undefined,
          )
        }
      } catch (failure) {
        // A later load decides: it has the same session, and its answer is the newer one.
        if (signedOut() || superseded()) {
          return
        }
        if (failure instanceof SignedOutError) {
          await signOut('sessionExpired')
        } else {
          loadFailed()
        }
      }
    },
    [fetchCurrentUser, fetchTasks, keep, loadFailed, now, offerExactIfWanted, offerIfAsked, registerForPush, signOut, sinceLoad, sinceSignIn, variant.apiBaseUrl],
  )

  /** Takes what another app shared, if anything, to show once the board can take it (#355). */
  const takeShare = useRef<() => void>(() => undefined)
  const sharesTaken = useRef(0)
  /**
   * The shares taken and not done with yet, by their files: the platform keeps each until its form
   * is closed (#432), so an app ended while it waits, or while its form is open, finds it again.
   */
  const sharesKept = useRef(new Map<PickedFile[], SharedDraft>())
  useEffect(() => {
    takeShare.current = () => {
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
    takeShare.current()
  }, [incoming])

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

  /** Drops the time zone the engine cached (#526), kept apart so the listener below stays put. */
  const dropTimeZone = useRef(resetTimeZone)
  useEffect(() => {
    dropTimeZone.current = resetTimeZone
  }, [resetTimeZone])

  /** How often the start has been tried: "try again" raises it, and the effect below runs anew. */
  const [attempt, setAttempt] = useState(0)

  /**
   * Whether a push arrived or was tapped while something held the start over back (#277): it is
   * owed, and comes once the form or sheet is closed or the change answered -- or with whatever
   * start over comes first, such as the return from a file opened in another app.
   */
  const owedByPush = useRef(false)
  /**
   * Starts over, when nothing holds it back: no form or account sheet open, no sign-in, no file
   * being opened and no change on its way. Coming back to the foreground does, and so does a push
   * (#277). Hands back whether it did.
   */
  const startOverIfFree = useCallback(() => {
    if (sheetOpen.current || signingIn.current || opening.current || inFlight.current > 0) {
      return false
    }
    owedByPush.current = false
    // A board that could not be loaded says it is being loaded again, as "Try again" does.
    setState((current) => (current.kind === 'board' && current.kept ? { ...current, kept: 'loading' } : current))
    setAttempt((count) => count + 1)
    return true
  }, [])

  /** Starts over if a push is owed one and nothing holds it back any more. */
  const settleOwed = useCallback(() => {
    if (owedByPush.current) {
      startOverIfFree()
    }
  }, [startOverIfFree])
  useEffect(() => {
    // After the effect above that keeps sheetOpen, which runs first.
    if (form === null && account === null) {
      settleOwed()
    }
  }, [form, account, settleOwed])

  /**
   * The last start over that a return to the foreground or a tapped push made, and when (#277). A
   * push tapped in the background brings the app back to the foreground, and the phone tells of
   * both, in either order: one start over is enough for the pair, so the second of the two within
   * {@link TAP_PAIR_MS} of the first is left out. A tap long after -- on Android's notification
   * shade, pulled over the open app -- starts over on its own, and so does every return to the
   * foreground without a tap.
   */
  const lastStartOver = useRef<{ tap: boolean; at: number } | null>(null)
  const startOverFor = useCallback(
    (tap: boolean) => {
      const last = lastStartOver.current
      if (last && last.tap !== tap && now() - last.at < TAP_PAIR_MS) {
        lastStartOver.current = null
        return
      }
      if (startOverIfFree()) {
        lastStartOver.current = { tap, at: now() }
      } else if (tap) {
        owedByPush.current = true
      }
    },
    [now, startOverIfFree],
  )

  // Back in the foreground, the app starts over: the backend may no longer serve this release,
  // and the board may have changed meanwhile. Not while a form or the account sheet is open or a
  // change is on its way, though: the sheet would lose what was typed -- and the account sheet's
  // own legal links leave the app -- and the board could miss the change. Nor while signing in:
  // the browser coming back is a return to the foreground, and starting over then finds no session
  // yet and could forget the one the sign-in is about to save.
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'active') {
        // The phone may be in another time zone now (#526): dropped first, even while a form is
        // open, so the board, drawn again once it is closed, and the reminders scheduled next take
        // the new one. Without it the app only stays in the old zone, so a failure stops nothing.
        try {
          dropTimeZone.current?.()
        } catch (failure) {
          console.warn('The time zone could not be read anew', failure)
        }
        // A share brings the app to the foreground; it waits for the board below, wherever the app is.
        takeShare.current()
      }
      // Not while a file is open in another app, or being opened: coming back from it is no reason.
      if (next === 'active') {
        startOverFor(false)
      }
    })
    return () => subscription.remove()
  }, [startOverFor])

  // A push (#277) says a task changed on another device: arrived while the app is in the
  // foreground, where it shows nothing (`foregroundBehaviour`), or tapped, the board loads anew --
  // and the reminders follow it. Not over a form or a change on its way, as on coming back to the
  // foreground: then it is owed, and comes once they are done. A new token is registered as it
  // comes.
  useEffect(() => {
    if (!push) {
      return
    }
    const stops = [
      push.onArrival(() => {
        if (!startOverIfFree()) {
          owedByPush.current = true
        }
      }),
      push.onOpened(() => startOverFor(true)),
      push.onTokenChange((token) => {
        sessionNow()
          .then((session) => session && registerForPush(session, token))
          .catch(() => undefined)
      }),
    ]
    return () => stops.forEach((stop) => stop())
  }, [push, registerForPush, sessionNow, startOverFor, startOverIfFree])

  useEffect(() => {
    /** From the kept session to the board, or to the sign-in. */
    const start = async () => {
      const signedOut = sinceSignIn()
      const superseded = sinceLoad()
      // Which releases the backend serves, and the kept session, are asked for at once, and the
      // kept board shown meanwhile. An app the backend no longer serves says so before anything
      // else; one that cannot find out in time carries on, since a slow or absent network is no
      // reason to lock anyone out.
      const [, minimum, outcome] = await Promise.all([
        showKept(),
        withinTime(fetchMinimumAppVersion().catch(() => null)),
        sessionNow().then(
          (session) => ({ session }),
          (failure: unknown) => ({ failure }),
        ),
      ])
      if (signedOut()) {
        return
      }
      // Too old stays too old, whatever load began meanwhile -- a sign-in's, say (#432).
      if (minimum && isTooOld(appVersion, minimum)) {
        setState({ kind: 'tooOld' })
        return
      }
      // A sign-in begun meanwhile decides what is shown, and what is kept: this start read the
      // keychain before it, and would sign it out again (#634).
      if (superseded() || signingIn.current) {
        return
      }
      let session: Session | null
      if ('session' in outcome) {
        session = outcome.session
      } else {
        // The keychain could not be read -- invalidated, restored from a backup: start afresh.
        console.warn('The kept session could not be read', outcome.failure)
        await signOut()
        return
      }
      if (session) {
        await showBoard(session)
      } else {
        // The session ran out, or there is none: its board, its files and its reminders go with it,
        // and whoever it was, so the next account's avatar starts from its own email.
        forgetFiles()
        setUser(null)
        const forgetting = (async () => {
          await keptBoard.clear().catch(() => undefined)
          await previews.clear().catch(() => undefined)
          // Waited for only so long, as in signOut (#699).
          await withinTime(reminders.replace([]).then(() => null, () => null), CLEARING_REMINDERS_MS)
        })()
        forgettingBoard.current = forgetting
        await forgetting
        if (forgettingBoard.current === forgetting) {
          forgettingBoard.current = null
        }
        // Already at the sign-in, it stays as it is, with whatever it says -- "account deleted", say.
        setState((current) => (current.kind === 'signedOut' ? current : { kind: 'signedOut' }))
      }
    }
    void start()
  }, [appVersion, attempt, fetchMinimumAppVersion, forgetFiles, keptBoard, previews, reminders, sessionNow, showBoard, showKept, signOut, sinceLoad, sinceSignIn])

  const retry = () => {
    setState({ kind: 'starting' })
    setAttempt((count) => count + 1)
  }

  /**
   * Asks the platform for the notifications' permission, and schedules the reminders and registers
   * for push once it is given (#273, #277).
   */
  const turnOnReminders = async () => {
    setOfferReminders(false)
    if (await reminders.ask().catch(() => false)) {
      keep()
      void offerExactIfWanted()
      // The same permission brings the pushes (#277).
      const session = await sessionNow().catch(() => null)
      if (session) {
        registerForPush(session)
      }
    }
  }

  /**
   * "Open settings": the system's setting for exact alarms. Allowed there, the return to the
   * foreground schedules the reminders anew, as exact ones (`Main.tsx`).
   */
  const allowExactAlarms = () => {
    exactAnswered.current = true
    setOfferExact(false)
    exactAlarms?.allow().catch((failure: unknown) => console.warn('The setting for exact alarms could not be opened', failure))
  }

  /** "Not now", to exact alarms: the offer is not made again. */
  const declineExactAlarms = () => {
    exactAnswered.current = true
    setOfferExact(false)
    exactAlarms?.decline().catch((failure: unknown) => console.warn('The declined offer could not be kept', failure))
  }

  /** "Got it": the colours are not explained again on this phone (#335). */
  const dismissLegend = () => {
    setExplainColours(false)
    legend?.dismiss().catch((failure: unknown) => console.warn('The explained colours could not be remembered', failure))
  }

  /** "Not now": the offer is not made again. */
  const declineReminders = () => {
    setOfferReminders(false)
    reminders.decline().catch((failure: unknown) => console.warn('The declined offer could not be kept', failure))
  }

  /** Loads the board again, keeping the one shown until the new one is there. */
  const reload = () => {
    setState((current) => (current.kind === 'board' ? { ...current, kept: 'loading' } : current))
    setAttempt((count) => count + 1)
  }

  /**
   * Whether the board shown may not be current, which no change is made to (#272): an update
   * replaces the whole task, so one made to an old copy would overwrite whatever changed since.
   * Says so, and the change is not sent -- nor kept to send later.
   */
  const refusedWhileKept = () => {
    if (state.kind !== 'board' || !state.kept) {
      return false
    }
    setRefused(true)
    return true
  }

  /**
   * Signs in with the variant's provider, with Google or with Apple: a Google session says so, to
   * be signed out of Google too. The ID token is traded for an app session at once (#281). Refused,
   * unanswered or not possible just now, the sign-in did not work; the next one brings a new token
   * to trade.
   */
  const signIn = async (via?: 'google' | 'apple') => {
    // One at a time: a second tap while the first sign-in is still under way would start another.
    if (signingIn.current) {
      return
    }
    signingIn.current = true
    try {
      const tokens = via === 'google' && google ? await google.signIn() : via === 'apple' && apple ? await apple.signIn() : await provider.signIn()
      if (!tokens) {
        return
      }
      const { idToken } = tokens
      if (!idToken) {
        throw new Error('The provider issued no ID token.')
      }
      // A start forgetting the board of a session that ran out is done first, so it does not
      // forget this one's.
      await forgettingBoard.current
      // A lookup begun before -- a return to the foreground, say -- read no session, and would
      // forget the one saved here once it is done: it is waited for first, and stood in for by this
      // sign-in until the session is saved, so none begins meanwhile.
      await (lookup.current ?? Promise.resolve(null)).catch(() => null)
      const signingInNow = (async (): Promise<Session> => {
        const session = appSessionFrom(await appSessions.start(idToken), idToken, via === 'google' ? via : undefined)
        await sessions.save(session)
        return session
      })()
      const standIn: Promise<Session | null> = signingInNow
        .catch(() => null)
        .finally(() => {
          if (lookup.current === standIn) {
            lookup.current = null
          }
        })
      lookup.current = standIn
      await showBoard(await signingInNow)
    } catch (failure) {
      // Logged for the device log -- the only trace a failed sign-in on a test device leaves.
      console.warn('Signing in failed', failure)
      // Google's SDK may be signed in though the app is not: forgotten, as signing out does.
      if (via === 'google') {
        signOutOfGoogle()
      }
      setState({ kind: 'signedOut', notice: 'signInFailed' })
    } finally {
      signingIn.current = false
    }
  }

  // A share opens "Add a task" once the board is current and nothing else is open over it: not
  // while signed out, nor over the kept board, which takes no change (#272), nor over a form, the
  // account sheet or a file, whatever they hold. Set while rendering, as React has state adjusted
  // to other state, rather than in an effect that would render the board once more without it.
  const [next] = shares
  if (next && state.kind === 'board' && !state.kept && !form && !account && !viewing) {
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

  const today = todayIso(new Date(now()))

  /** Whether the board has anything to be reminded of: the offer explains itself by it (#273). */
  const remindable = useMemo(
    () => state.kind === 'board' && remindersFor(state.tasks, now(), messages).length > 0,
    [messages, now, state],
  )

  /** Applies a change to the board's tasks, if the board is what is shown. */
  const setTasks = (change: (tasks: BoardTask[]) => BoardTask[]) =>
    setState((current) => (current.kind === 'board' ? { ...current, tasks: change(current.tasks) } : current))

  const replace = (task: BoardTask) => setTasks((tasks) => tasks.map((each) => (each.id === task.id ? task : each)))

  /**
   * The session to send a change to the board as -- the one door every such change goes through,
   * so none is sent while the board shown may not be current (#272).
   */
  const caller = async (): Promise<Caller> => {
    const board = shown.current
    if (board.kind === 'board' && board.kept) {
      throw new KeptBoardShownError()
    }
    return signedInCaller()
  }

  /**
   * The session to send a request as. Deleting the account goes this way: it does not depend on how
   * current the board is.
   */
  const signedInCaller = async (): Promise<Caller> => {
    const session = await sessionNow()
    if (!session) {
      throw new SignedOutError()
    }
    return { baseUrl: variant.apiBaseUrl, token: session.token }
  }

  /**
   * What a failed change leads to: the sign-in, when the session has ended -- that is no failure
   * of the change -- and otherwise the text that says what did not work.
   *
   * A change that got no answer in time may have arrived all the same (#311), so the board is
   * loaded again: it shows whether it did, and until a load works the board counts as possibly out
   * of date and refuses changes (#272) -- a second try sent blind could add the task twice.
   *
   * @returns the text, or null once the app has signed out or said why nothing could be changed
   */
  const failed = async (cause: unknown, text: string): Promise<string | null> => {
    // A task put back but not to its own date failed on the update that dates it back (#426).
    const reason = cause instanceof NotDatedBackError ? cause.cause : cause
    if (reason instanceof SignedOutError) {
      await signOut('sessionExpired')
      return null
    }
    if (reason instanceof KeptBoardShownError) {
      setRefused(true)
      return null
    }
    console.warn('A change was not saved', cause)
    if (reason instanceof TimedOutError) {
      reload()
    }
    return text
  }

  /** Deletes the account, then signs out; says why on the sheet when the backend refused. */
  const removeAccount = async (): Promise<boolean> => {
    // Nothing else is offered until the backend answers: a sign-out and a new sign-in meanwhile
    // would leave this answer to sign out a session that never asked for it.
    setAccount({ deleting: true })
    // Another change can still find the session ended meanwhile, and sign out: the answer is then
    // the old account's, and neither signs out nor says anything to whoever signed in next (#428).
    const signedOut = sinceSignIn()
    let turnedAway: boolean
    try {
      turnedAway = await sending(async () => {
        const caller = await signedInCaller()
        try {
          await deleteAccount(caller)
          return false
        } catch (failure) {
          // An account signed in with Apple goes only once Apple confirms it (#635): the backend
          // says so, and Apple's sheet comes up once more; turned away, nothing is deleted.
          if (!(failure instanceof RequestFailedError && failure.status === 428) || !apple) {
            throw failure
          }
          const code = await apple.confirm()
          if (code === null) {
            return true
          }
          await deleteAccount(caller, code)
          return false
        }
      })
    } catch (cause) {
      if (signedOut()) {
        return false
      }
      const text = await failed(cause, messages.errors.deleteAccount)
      // Whatever the failure, the sheet is offered again -- only one the session's end closed
      // meanwhile stays closed.
      setAccount((current) => current && { failure: text ?? undefined })
      return false
    }
    if (signedOut()) {
      return false
    }
    if (turnedAway) {
      setAccount((current) => current && {})
      return false
    }
    await signOut('accountDeleted')
    return true
  }

  /** Runs a change, counted as on its way until it is done. */
  const sending = async <T,>(change: () => Promise<T>): Promise<T> => {
    inFlight.current += 1
    try {
      return await change()
    } finally {
      inFlight.current -= 1
      // A push held back by the change is owed its start over now (#277).
      if (inFlight.current === 0) {
        settleOwed()
      }
    }
  }

  /** Marks a task as having a change on its way, or no longer; false when one already was. */
  const markBusy = (task: BoardTask, isBusy: boolean) => {
    if (isBusy && busyIds.current.has(task.id)) {
      return false
    }
    if (isBusy) {
      busyIds.current.add(task.id)
    } else {
      busyIds.current.delete(task.id)
    }
    setBusy(new Set(busyIds.current))
    return true
  }

  /**
   * Offers to put deleted tasks back, joining any offer still standing, each delete restarting the
   * countdown for all of them (#426); null withdraws it.
   */
  const offerUndo = (tasks: BoardTask[] | null) => {
    const offered = tasks && [...(undoable.current ?? []), ...tasks]
    undoable.current = offered
    deletes.current += 1
    setDeleted(offered && { tasks: offered, key: deletes.current })
  }

  /** Saves the form; whatever form is open by the time the backend answers is left alone. */
  const save = async (values: TaskValues): Promise<boolean> => {
    const started = form
    const task = started?.task
    const signedOut = sinceSignIn()
    let attachLater: { task: BoardTask; files: PickedFile[]; links: SharedLink[] } | undefined
    setFailure(undefined)
    if (task && !markBusy(task, true)) {
      return false
    }
    if (started?.shared) {
      sharesSaving.current.add(started.shared)
    }
    // Its files stay on the phone until they are attached, whatever closes the form meanwhile.
    const releasePending = hold(started?.pending ?? [])
    try {
      await sending(async () => {
        if (task) {
          const saved = await changes.update(await caller(), { ...task, ...values })
          if (signedOut()) {
            return
          }
          replace(saved)
          keep((kept) => kept.set(saved.id, saved))
        } else {
          const draft = started?.opened === undefined ? undefined : draftUploads.current.get(started.opened)
          const input = { ...values, state: 'TODO' } as const
          let created: BoardTask | undefined
          if (changes.drafts && draft?.id !== undefined && !draft.unavailable) {
            try {
              created = await changes.drafts.add(await caller(), draft.id, input)
              draft.added = true
            } catch (cause) {
              // Swept while the form stood open past the hour (#381): added the way it was before
              // drafts, its files uploaded again from the phone. A task the draft became is no 404
              // (#427); one deleted elsewhere after a lost answer is, and is added again.
              if (!(cause instanceof RequestFailedError && cause.status === 404)) {
                throw cause
              }
              draft.unavailable = true
              draft.uploaded.clear()
            }
          }
          // Swept, the draft is added afresh -- not as whoever signed in after a sign-out (#428).
          if (signedOut()) {
            return
          }
          created ??= await changes.create(await caller(), input)
          if (signedOut()) {
            return
          }
          // A retried Add whose first answer was lost brings a task the reload may have shown (#427).
          setTasks((tasks) => [...tasks.filter((shown) => shown.id !== created.id), created])
          keep((kept) => kept.set(created.id, created))
          // What is not on the draft yet -- all of it, without one -- goes up now, as before #381.
          attachLater = {
            task: created,
            files: (started?.pending ?? []).filter((file) => !draft?.uploaded.has(file)),
            links: files?.addLink ? (started?.links ?? []) : [],
          }
        }
      })
      if (attachLater) {
        await attachPending(attachLater.task, attachLater.files, attachLater.links)
      }
      setForm((current) => (current === started ? null : current))
      return true
    } catch (cause) {
      if (signedOut()) {
        return false
      }
      const text = await failed(cause, task ? messages.errors.updateTask : messages.errors.createTask)
      if (text) {
        setForm((current) => (current === started && current ? { ...current, failure: text } : current))
      }
      return false
    } finally {
      releasePending()
      if (task) {
        markBusy(task, false)
      }
      if (started?.shared) {
        sharesSaving.current.delete(started.shared)
        // Closed while it was added: its copies are let go now. Still open, they go with the form.
        if (formNow.current?.shared !== started.shared) {
          forgetShare(started.shared)
        }
      }
    }
  }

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
      setRefused(true)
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

  const toggle = async (task: BoardTask) => {
    if (refusedWhileKept() || !markBusy(task, true)) {
      return
    }
    const next: BoardTask = { ...task, state: task.state === 'DONE' ? 'TODO' : 'DONE' }
    const signedOut = sinceSignIn()
    setFailure(undefined)
    replace(next)
    try {
      const saved = await sending(async () => changes.update(await caller(), next))
      // Answered after a sign-out: the next account's task of the same id is not this one (#428).
      if (signedOut()) {
        return
      }
      replace(saved)
      keep((kept) => kept.set(saved.id, saved))
    } catch (cause) {
      if (signedOut()) {
        return
      }
      replace(task)
      setFailure((await failed(cause, messages.errors.updateTask)) ?? undefined)
    } finally {
      markBusy(task, false)
    }
  }

  /** Deletes the tasks at once, putting back any the backend keeps, and offers to undo the rest. */
  const remove = async (tasks: BoardTask[]) => {
    const gone = new Set(tasks.map((task) => task.id))
    setFailure(undefined)
    setForm(null)
    setTasks((current) => current.filter((task) => !gone.has(task.id)))
    const signedOut = sinceSignIn()
    const outcomes = await sending(() =>
      caller().then(
        // A few at a time, inside the API's burst (#607).
        (session) => settledInTurn(tasks, REQUESTS_AT_ONCE, (task) => changes.remove(session, task)),
        // Without a session, none of them went.
        (cause: unknown) => tasks.map((): PromiseSettledResult<void> => ({ status: 'rejected', reason: cause })),
      ),
    )
    // Answered after a sign-out, it is the old account's: nothing to put back, keep or undo (#428).
    if (signedOut()) {
      return
    }
    const kept = tasks.filter((_task, index) => outcomes[index].status === 'rejected')
    const removed = tasks.filter((_task, index) => outcomes[index].status === 'fulfilled')
    if (kept.length > 0) {
      setTasks((current) => [...current, ...kept])
      const cause = (outcomes.find((outcome) => outcome.status === 'rejected') as PromiseRejectedResult).reason
      const text = await failed(cause, messages.errors.deleteTask)
      if (!text) {
        return
      }
      setFailure(text)
    }
    if (removed.length > 0) {
      keep((kept) => removed.forEach((task) => kept.delete(task.id)))
      offerUndo(removed)
    }
  }

  /** Puts back what was deleted, once, and each task that could be; says so if one could not. */
  const undo = async () => {
    const tasks = undoable.current
    // Refused before the offer is withdrawn: it stands for the rest of its time (#272).
    if (!tasks || refusedWhileKept()) {
      return
    }
    offerUndo(null)
    setFailure(undefined)
    const signedOut = sinceSignIn()
    const outcomes = await sending(() =>
      caller().then(
        (session) => settledInTurn(tasks, REQUESTS_AT_ONCE, (task) => changes.restore(session, task, today)),
        (cause: unknown) => tasks.map((): PromiseSettledResult<BoardTask> => ({ status: 'rejected', reason: cause })),
      ),
    )
    if (signedOut()) {
      return
    }
    // A task put back but not to its own date is shown all the same (#426): it exists.
    const restored: BoardTask[] = []
    const lost: unknown[] = []
    const notDatedBack: NotDatedBackError[] = []
    for (const outcome of outcomes) {
      if (outcome.status === 'fulfilled') {
        restored.push(outcome.value)
      } else if (outcome.reason instanceof NotDatedBackError) {
        restored.push(outcome.reason.task)
        notDatedBack.push(outcome.reason)
      } else {
        lost.push(outcome.reason)
      }
    }
    setTasks((current) => [...current, ...restored])
    keep((kept) => restored.forEach((task) => kept.set(task.id, task)))
    // One failure is said: an ended session first, which signs out, then a task not put back at
    // all, then one not put back to its own date (#426), as on the website.
    const failures = [...lost, ...notDatedBack]
    const ended = failures.find((failure) => (failure instanceof NotDatedBackError ? failure.cause : failure) instanceof SignedOutError)
    const cause = ended ?? failures[0]
    if (failures.length > 0) {
      const text = cause instanceof NotDatedBackError ? messages.undo.notDatedBack : messages.failures.restoring
      setFailure((await failed(cause, text)) ?? undefined)
    }
  }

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

  /** Stable, so that a new render of the board does not restart the undo's countdown. */
  const dismissUndo = useCallback(() => {
    undoable.current = null
    setDeleted(null)
  }, [])

  return (
    <SafeAreaProvider>
      {/* Android's is drawn over the app, its icons white unless told otherwise (#662); iOS follows the theme itself. */}
      {Platform.OS === 'android' ? <StatusBar style={darkMode ? 'light' : 'dark'} /> : null}
      <SafeAreaView style={styles.screen}>
        {state.kind === 'signedOut' ? (
          <SignedOutScreen
            variant={variant}
            darkMode={darkMode}
            language={language}
            appVersion={appVersion}
            messages={messages}
            styles={styles}
            notice={state.notice}
            onSignIn={() => signIn()}
            onSignInWithGoogle={google && variant.google ? () => signIn('google') : undefined}
            onSignInWithApple={apple && appleAvailable ? () => signIn('apple') : undefined}
          />
        ) : state.kind === 'board' ? (
          <BoardBoundary
            messages={messages}
            styles={styles}
            onRetry={() => {
              setForm(null)
              setViewing(null)
              // Not while the account is being deleted: nothing else is offered until the backend answers.
              setAccount((current) => (current?.deleting ? current : null))
            }}
          >
            <BoardScreen
              tasks={state.tasks}
              today={today}
              language={language}
              messages={messages}
              styles={styles}
              failure={
                refused && state.kept
                  ? state.kept === 'loading'
                    ? messages.offline.wait
                    : messages.offline.readOnly
                  : failure
              }
              deleted={deleted ? { count: deleted.tasks.length, key: deleted.key } : undefined}
              busy={busy}
              onAdd={() => {
                if (!refusedWhileKept()) {
                  addsOpened.current += 1
                  setForm({ opened: `add-${addsOpened.current}` })
                }
              }}
              onOpen={(task) => refusedWhileKept() || setForm({ task })}
              onToggle={(task) => void toggle(task)}
              onClearCompleted={() =>
                refusedWhileKept() ||
                void remove(state.tasks.filter((task) => task.state === 'DONE' && isChangeable(task)))
              }
              onUndo={() => void undo()}
              onDismissUndo={dismissUndo}
              onAccount={() => setAccount({})}
              // The backend's word on who it is, and until it has spoken the email the session knows.
              who={user ?? { email: state.email ?? '' }}
              kept={
                state.kept === 'failed'
                  ? { failed: true, since: describeTime(state.loadedAt, language) }
                  : state.kept
                    ? { failed: false }
                    : undefined
              }
              onRetry={reload}
              files={files ? { link: previewLink, onOpen: (task, attachment) => void openFile(task, attachment) } : undefined}
              offer={
                // With push, there is always something to offer: changes made on other devices (#277).
                offerReminders && !state.kept && (remindable || !!push)
                  ? { onTurnOn: () => void turnOnReminders(), onNotNow: declineReminders }
                  : undefined
              }
              late={
                offerExact && !state.kept && remindable
                  ? { onOpenSettings: allowExactAlarms, onNotNow: declineExactAlarms }
                  : undefined
              }
              legend={explainColours ? { onDismiss: dismissLegend } : undefined}
            />
            <Sheet testID="task-form" visible={form !== null} styles={styles} onRequestClose={() => setForm(null)}>
              {form ? (
                <TaskForm
                  key={form.task?.id ?? (form.share ? `share-${form.share}` : 'new')}
                  task={form.task}
                  today={today}
                  language={language}
                  messages={messages}
                  styles={styles}
                  theme={theme}
                  failure={form.failure}
                  onSave={save}
                  onDelete={form.task ? () => void remove([form.task!]) : undefined}
                  onRemoveFile={files && form.task ? (attachment) => void removeFile(form.task!, attachment) : undefined}
                  busy={form.task ? busy.has(form.task.id) : draftWorking}
                  pending={form.task ? undefined : (form.pending ?? [])}
                  // Offered only where they can be added: none would otherwise go without a word.
                  pendingLinks={form.task || !files?.addLink ? undefined : form.links}
                  onUnpickLink={(link) =>
                    setForm((current) => current && { ...current, links: current.links?.filter((each) => each !== link) })
                  }
                  draft={form.description}
                  uploading={uploading?.taskId === (form.task?.id ?? 'new') ? uploading : null}
                  onAttach={files?.upload && pickFile ? (source) => void attach(source) : undefined}
                  onUnpick={(file) => {
                    setForm((current) => current && { ...current, pending: current.pending?.filter((each) => each !== file) })
                    letGoFromDraft(form.opened, file)
                  }}
                  onCancel={() => setForm(null)}
                />
              ) : null}
            </Sheet>
            <FileViewer
              file={viewing}
              messages={messages}
              styles={styles}
              onClose={() => setViewing(null)}
              onDownload={
                documents?.save && viewing ? () => saveViewed(viewing) : undefined
              }
            />
            <Sheet
              testID="account-sheet"
              visible={account !== null}
              styles={styles}
              onRequestClose={() => setAccount((current) => (current?.deleting ? current : null))}
            >
              <AccountScreen
                email={state.email}
                language={language}
                messages={messages}
                styles={styles}
                theme={theme}
                appVersion={appVersion}
                failure={account?.failure}
                deleting={account?.deleting ?? false}
                onSignOut={() => void signOut()}
                onDelete={removeAccount}
                onDone={() => setAccount(null)}
              />
            </Sheet>
          </BoardBoundary>
        ) : state.kind === 'tooOld' ? (
          <View style={styles.signedOut}>
            <Text style={styles.notice}>{messages.update.required}</Text>
            <Pressable accessibilityRole="button" style={styles.button} onPress={retry}>
              <Text style={styles.buttonText}>{messages.board.retry}</Text>
            </Pressable>
          </View>
        ) : state.kind === 'failed' ? (
          <View style={styles.signedOut}>
            <Text style={styles.notice}>{messages.failures.loading}</Text>
            <Pressable accessibilityRole="button" style={styles.button} onPress={retry}>
              <Text style={styles.buttonText}>{messages.board.retry}</Text>
            </Pressable>
          </View>
        ) : (
          <ActivityIndicator color={theme.accent} accessibilityLabel={messages.board.loading} />
        )}
      </SafeAreaView>
    </SafeAreaProvider>
  )
}

/** The words for each reason the sign-in is shown. */
function noticeText(notice: SignedOutNotice, messages: Messages) {
  switch (notice) {
    case 'sessionExpired':
      return messages.board.sessionExpired
    case 'signInFailed':
      return messages.signedOut.failed
    case 'accountDeleted':
      return messages.account.deleted
  }
}

function SignedOutScreen({
  variant,
  language,
  appVersion,
  messages,
  styles,
  notice,
  darkMode,
  onSignIn,
  onSignInWithGoogle,
  onSignInWithApple,
}: {
  variant: Variant
  language: Language
  appVersion: string
  messages: Messages
  styles: Styles
  notice?: SignedOutNotice
  /** Whether the phone is in dark mode, which Google's button follows. */
  darkMode: boolean
  onSignIn: () => void
  /** Present where the variant signs in with Google and the app can (#280). */
  onSignInWithGoogle?: () => void
  /** Present where the variant signs in with Apple and the phone can (#281). */
  onSignInWithApple?: () => void
}) {
  return (
    <View style={styles.board}>
      <View style={styles.signedOutHead}>
        <AboutLink messages={messages} styles={styles} />
      </View>
      <View style={styles.signedOut}>
        <Text style={styles.title}>TaskFest</Text>
        <Text style={styles.muted}>{messages.signedOut.tagline}</Text>
        {notice ? (
          <Text style={notice === 'accountDeleted' ? styles.muted : styles.notice}>{noticeText(notice, messages)}</Text>
        ) : null}
        {onSignInWithGoogle ? (
          <GoogleButton darkMode={darkMode} label={messages.signedOut.google} styles={styles} onPress={onSignInWithGoogle} />
        ) : null}
        {onSignInWithApple ? <AppleButton darkMode={darkMode} onPress={onSignInWithApple} /> : null}
        {variant.signIn ? (
          <Pressable accessibilityRole="button" style={styles.button} onPress={onSignIn}>
            <Text style={styles.buttonText}>{messages.signedOut.signInWith(variant.signIn.label)}</Text>
          </Pressable>
        ) : onSignInWithGoogle || onSignInWithApple ? null : (
          <Text style={styles.muted}>{messages.signedOut.notConfigured}</Text>
        )}
        {onSignInWithApple ? <Text style={styles.muted}>{messages.signedOut.appleHiddenEmail}</Text> : null}
      </View>
      <LegalLinks language={language} messages={messages} styles={styles} appVersion={appVersion} />
    </View>
  )
}

/**
 * Google's official sign-in button, as the website shows it (#325): Google's rules allow its "G"
 * only inside its own button, in its own light or dark theme, so the image is the button. Its
 * words are Google's English whatever the app speaks, and the screen reader is told so on iOS;
 * Android's has no way to be told.
 */
function GoogleButton({
  darkMode,
  label,
  styles,
  onPress,
}: {
  darkMode: boolean
  label: string
  styles: Styles
  onPress: () => void
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityLanguage="en"
      // Google draws it 40 high; the finger gets the 48 a touch target should have.
      hitSlop={{ top: 4, bottom: 4 }}
      style={({ pressed }) => [styles.googleButton, pressed && styles.pressed]}
      onPress={onPress}
    >
      <Image testID="google-sign-in-image" source={darkMode ? googleSignInButton.dark : googleSignInButton.light} style={styles.googleImage} />
    </Pressable>
  )
}

/** A moment as the user's language writes it: "10 Oct, 08:00". */
function describeTime(epochMs: number, language: Language) {
  return new Date(epochMs).toLocaleString(localeOf(language), {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  })
}
