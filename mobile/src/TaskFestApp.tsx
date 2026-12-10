import { StatusBar } from 'expo-status-bar'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ActivityIndicator, AppState, Image, Platform, Pressable, Text, useColorScheme, View } from 'react-native'
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context'
import { RequestFailedError, VERSION_CHECK_MS, type BoardTask, type Caller } from './api'
import { FileViewer } from './Attachments'
import type { SharedDraft, SharedLink } from './incoming'
import type { PickSource } from './pick'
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
import type { Session } from './session'
import type { SessionStore, Tokens, Trade } from './staySignedIn'
import { Sheet } from './Sheet'
import { stylesFor, type Styles } from './styles'
import { TaskForm, type TaskValues } from './TaskForm'
import { dark, light } from './theme'
import { useBoard, type SignedOutNotice, type TaskChanges } from './useBoard'
import { useFiles, type Form } from './useFiles'
import { useSession } from './useSession'
import type { Variant } from './variants'
import {
  catalogues,
  googleSignInButton,
  localeOf,
  type Attachment,
  type CurrentUser,
  type Language,
  type Messages,
  type Task,
} from './web'

export type { TaskChanges } from './useBoard'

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

/** The account sheet over the board: whether a delete is on its way, or what went wrong with the last. */
type Account = { deleting?: boolean; failure?: string }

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
    google,
    apple,
    fetchCurrentUser,
    fetchMinimumAppVersion,
    appVersion,
    now,
    changes,
    attachments: files,
    pickFile,
    documents,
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
  /** The session (#735), which every other part asks before acting on a late answer. */
  const { session: sessionPart, appleAvailable } = useSession({ ...dependencies, baseUrl: variant.apiBaseUrl })
  const { sessionNow, sinceSignIn } = sessionPart
  const messages = catalogues[language]
  const darkMode = useColorScheme() === 'dark'
  const theme = darkMode ? dark : light
  const styles = useMemo(() => stylesFor(theme), [theme])
  const [form, setForm] = useState<Form | null>(null)
  /** How often the start has been tried: "try again" raises it, and the start runs anew. */
  const [attempt, setAttempt] = useState(0)
  const [account, setAccount] = useState<Account | null>(null)
  const [failure, setFailure] = useState<string>()
  /** What other apps shared, oldest first, each waiting until the board can take it (#355). */
  const [shares, setShares] = useState<{ draft: SharedDraft; number: number }[]>([])
  /** The form open now, for an answer that arrives after it may have closed. */
  const formNow = useRef<Form | null>(null)
  useEffect(() => {
    formNow.current = form
  }, [form])
  /** How many add forms the Add button has opened: each one's number, for its draft (#381). */
  const addsOpened = useRef(0)
  /** Whether the reminders may be offered (#273): they may be asked for, and the offer was not answered. */
  const [offerReminders, setOfferReminders] = useState(false)
  /** Whether exact alarms may be offered (#665): the reminders are on, they are not, and it was not answered. */
  const [offerExact, setOfferExact] = useState(false)
  /** Set once it is answered: a look begun before the answer, and ending after it, then offers nothing. */
  const exactAnswered = useRef(false)
  /** Whether the board's colours still need explaining (#335): until dismissed once on this phone. */
  const [explainColours, setExplainColours] = useState(false)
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
  /** Changes on their way, and whether a form or the account sheet is open: the foreground start waits for neither. */
  const inFlight = useRef(0)
  const sheetOpen = useRef(false)
  useEffect(() => {
    sheetOpen.current = form !== null || account !== null
  }, [form, account])
  /** Who the backend says is signed in, for the board's avatar (#731); null until it has said. */
  const [user, setUser] = useState<CurrentUser | null>(null)
  /** The board (#735), handed the session, and what it asks of the rest of the app. */
  const board = useBoard(
    sessionPart,
    { ...dependencies, previews, baseUrl: variant.apiBaseUrl, messages },
    {
      signOut: (notice) => signOut(notice),
      startAgain: () => setAttempt((count) => count + 1),
      loaded: (session, isCurrent) => {
        void offerIfAsked()
        void offerExactIfWanted()
        // At every load, which sends only what the backend does not know yet: a new session's
        // registration, after every sign-in, or a new token (#277).
        registerForPush(session)
        // Who it is, for the avatar (#731), at every load, as the website asks at every visit:
        // the board does not wait for it, and without it the avatar shows the email's initials.
        fetchCurrentUser({ baseUrl: variant.apiBaseUrl, token: session.token }).then(
          (who) => isCurrent() && setUser(who),
          () => undefined,
        )
      },
      sending: (change) => sending(change),
      setFailure,
      closeForm: () => setForm(null),
    },
  )
  const {
    state,
    refused,
    showStarting,
    showTooOld,
    showSignIn,
    markLoadingAgain,
    busy,
    deleted,
    today,
    remindable,
    keep,
    showKept,
    showBoard,
    sinceLoad,
    reload,
    refusedWhileKept,
    setTasks,
    replace,
    caller,
    failed,
    markBusy,
    toggle,
    remove,
    undo,
    dismissUndo,
    forgetView,
    forgetBoard,
    showSignedOut,
  } = board
  /** A task's files (#735), handed the session, the board and the form. */
  const {
    viewing,
    setViewing,
    uploading,
    setUploading,
    draftWorking,
    forgetFiles,
    isOpening,
    hold,
    draftFor,
    attach,
    attachPending,
    letGoFromDraft,
    openFile,
    removeFile,
    saveViewed,
    previewLink,
  } = useFiles(
    sessionPart,
    board,
    { ...dependencies, previews, messages },
    {
      form,
      setForm,
      formNow,
      sheetOpen,
      sending: (change) => sending(change),
      setFailure,
      signOut: (notice) => signOut(notice),
    },
  )

  /**
   * The start forgetting the board of a session that ran out, while it does: a sign-in begun
   * meanwhile waits for it, or its board and reminders would be forgotten with the old ones (#634).
   */
  const forgettingBoard = useRef<Promise<void> | null>(null)

  /**
   * Forgets the session on the phone and everything shown for it, and goes back to the sign-in.
   * The one way out: whatever the app keeps for a signed-in user goes here.
   *
   * A lookup under way is waited for first; and a start, a load or a change begun before the
   * sign-out finds it counted and gives up.
   */
  /**
   * What goes at once when a session has ended -- signed out, or found run out at the start: the
   * backend's view of the board, so a change answered meanwhile does not keep it again; the offer
   * to undo and the refusal; its files, so one downloaded meanwhile finds its session gone, neither
   * shown nor kept; and whoever it was, so the next account's avatar starts from its own email.
   */
  const forgetSessionAtOnce = useCallback(() => {
    forgetView()
    forgetBoard()
    forgetFiles()
    setUser(null)
  }, [forgetBoard, forgetFiles, forgetView])

  /** What the phone keeps for a session that has ended: its board, its previews, its reminders. */
  const forgetSessionKept = useCallback(async () => {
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
  }, [keptBoard, previews, reminders])

  /** What is shown for a session that has ended, over its board: the offers, a form, a failure. */
  const forgetSessionShown = useCallback(() => {
    setOfferReminders(false)
    setOfferExact(false)
    // An upload's own end no longer clears it once its session has ended.
    setUploading(null)
    setForm(null)
    setAccount(null)
    setFailure(undefined)
  }, [setUploading])

  const signOut = useCallback(
    (notice?: SignedOutNotice) =>
      sessionPart.signOut({
        // Refused, or gone with the account, the session has ended at the backend already.
        endAtBackend: notice !== 'sessionExpired' && notice !== 'accountDeleted',
        atOnce: forgetSessionAtOnce,
        then: async () => {
          await forgetSessionKept()
          forgetSessionShown()
          showSignedOut(notice)
        },
      }),
    [forgetSessionAtOnce, forgetSessionKept, forgetSessionShown, sessionPart, showSignedOut],
  )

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

  /** Drops the time zone the engine cached (#526), kept apart so the listener below stays put. */
  const dropTimeZone = useRef(resetTimeZone)
  useEffect(() => {
    dropTimeZone.current = resetTimeZone
  }, [resetTimeZone])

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
    if (sheetOpen.current || sessionPart.isSigningIn() || isOpening() || inFlight.current > 0) {
      return false
    }
    owedByPush.current = false
    // A board that could not be loaded says it is being loaded again, as "Try again" does.
    markLoadingAgain()
    setAttempt((count) => count + 1)
    return true
  }, [isOpening, markLoadingAgain, sessionPart])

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
        showTooOld()
        return
      }
      // A sign-in begun meanwhile decides what is shown, and what is kept: this start read the
      // keychain before it, and would sign it out again (#634).
      if (superseded() || sessionPart.isSigningIn()) {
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
        // The session ran out, or there is none: all of it goes, as at a sign-out, so nothing of
        // it reaches whoever signs in next.
        forgetSessionAtOnce()
        const forgetting = forgetSessionKept()
        forgettingBoard.current = forgetting
        await forgetting
        if (forgettingBoard.current === forgetting) {
          forgettingBoard.current = null
        }
        // A sign-out, a sign-in or a newer start meanwhile shows what it shows: not the sign-in again.
        if (signedOut() || superseded()) {
          return
        }
        forgetSessionShown()
        // Already at the sign-in, it stays as it is, with whatever it says -- "account deleted", say.
        showSignIn()
      }
    }
    void start()
  }, [appVersion, attempt, fetchMinimumAppVersion, forgetSessionAtOnce, forgetSessionKept, forgetSessionShown, sessionNow, sessionPart, showBoard, showKept, showSignIn, showTooOld, signOut, sinceLoad, sinceSignIn])

  const retry = () => {
    showStarting()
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

  /** Signs in (#281), the board shown once it has; a start forgetting an old board is done first (#634). */
  const signIn = (via?: 'google' | 'apple') =>
    sessionPart.signIn(via, {
      first: () => forgettingBoard.current,
      signedIn: showBoard,
      failed: () => showSignIn('signInFailed'),
    })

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

  /**
   * The session to send a request as. Deleting the account goes this way: it does not depend on how
   * current the board is.
   */
  const signedInCaller = sessionPart.caller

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
      // Signed in with Apple, Apple confirms it first (#635); turned away, nothing is deleted.
      turnedAway = (await sending(async () => sessionPart.removeAccount(await signedInCaller()))) === 'turnedAway'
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
          const draft = started?.opened === undefined ? undefined : draftFor(started.opened)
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
