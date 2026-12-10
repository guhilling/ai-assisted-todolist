import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { SignedOutError, TimedOutError, type BoardTask, type Caller } from './api'
import type { KeptBoardStore } from './keptBoard'
import type { ReminderScheduler } from './notifications'
import type { PreviewStore } from './previews'
import { remindersFor } from './reminders'
import { hasEnded, type Session } from './session'
import type { SessionStore } from './staySignedIn'
import type { SessionPart } from './useSession'
import { NotDatedBackError, REQUESTS_AT_ONCE, settledInTurn, todayIso, type Messages, type Task, type TaskInput } from './web'

/** A change asked for while the board shown may not be current: refused, not sent (#272). */
export class KeptBoardShownError extends Error {
  constructor() {
    super('The board shown may not be current.')
    this.name = 'KeptBoardShownError'
  }
}

/** Why the sign-in is shown, when there is something to say about it. */
export type SignedOutNotice = 'sessionExpired' | 'signInFailed' | 'accountDeleted'

/** What the app shows: the start, the sign-in, the board and its ways of not being current. */
export type State =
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

/** What the board needs from outside the app: the app's own dependencies of these names. */
export type BoardDependencies = {
  /** Read for the kept board's account: shown only while its session is kept and still good. */
  sessions: SessionStore
  fetchTasks(caller: Caller): Promise<BoardTask[]>
  changes: TaskChanges
  keptBoard: KeptBoardStore
  previews: PreviewStore
  reminders: ReminderScheduler
  now(): number
  /** Where the backend is: the variant's. */
  baseUrl: string
  /** The texts, in the user's language. */
  messages: Messages
}

/**
 * What the board asks of the rest of the app, read when it is needed: the latest given, so the
 * board's own steps stay the same from render to render.
 */
export type BoardApp = {
  /** Signs out, with everything else the app keeps for the session. */
  signOut(notice: 'sessionExpired'): Promise<void>
  /** Starts the app over, which loads the board again. */
  startAgain(): void
  /** What else happens at every load that worked, while `isCurrent` says it still counts. */
  loaded(session: Session, isCurrent: () => boolean): void
  /** Runs a change, counted as on its way until it is done. */
  sending<T>(change: () => Promise<T>): Promise<T>
  /** Says on the board why a change did not work, or nothing. */
  setFailure(text: string | undefined): void
  /** Closes the form over the board. */
  closeForm(): void
}

/**
 * The board (#735): loading it, keeping the backend's view of it on the phone (#272), showing a
 * kept one, refusing a change while it may be out of date, and the changes to its tasks with their
 * busy marks and the offer to undo a delete. It also holds what the app shows, from the start to
 * the sign-in, since the board's loads decide most of it.
 *
 * It is handed the session, which it asks before acting on an answer that may have arrived after a
 * sign-out (#428).
 */
export function useBoard(session: SessionPart, deps: BoardDependencies, given: BoardApp) {
  const { sessions, fetchTasks, changes, keptBoard, previews, reminders, now, baseUrl, messages } = deps
  const { sinceSignIn } = session
  const app = useRef(given)
  // Before any effect or answer can call it: never the last render's.
  useLayoutEffect(() => {
    app.current = given
  })
  const [state, setState] = useState<State>({ kind: 'starting' })
  /** Whether a change was refused because the board shown may not be current (#272), until it is. */
  const [refused, setRefused] = useState(false)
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

  /**
   * Loads the session's board and shows it; one shown already stays while it loads, and a load
   * that finds the session ended signs out.
   */
  const showBoard = useCallback(
    async (session: Session) => {
      const signedOut = sinceSignIn()
      const superseded = sinceLoad()
      // A board already shown stays while it loads anew, and with it any form open over it.
      setState((current) => (current.kind === 'board' ? current : { kind: 'loading' }))
      try {
        const tasks = await fetchTasks({ baseUrl, token: session.token })
        if (!signedOut() && !superseded()) {
          const email = session.email
          const loadedAt = now()
          setState({ kind: 'board', tasks, email, loadedAt })
          // A change refused because the board was not current is moot once it is.
          setRefused(false)
          agreed.current = email ? { account: email, loadedAt, tasks: new Map(tasks.map((task) => [task.id, task])) } : null
          keep()
          // What the rest of the app does at every load: the offers, push, who it is (#731).
          app.current.loaded(session, () => !signedOut() && !superseded())
        }
      } catch (failure) {
        // A later load decides: it has the same session, and its answer is the newer one.
        if (signedOut() || superseded()) {
          return
        }
        if (failure instanceof SignedOutError) {
          await app.current.signOut('sessionExpired')
        } else {
          loadFailed()
        }
      }
    },
    [baseUrl, fetchTasks, keep, loadFailed, now, sinceLoad, sinceSignIn],
  )

  /** Loads the board again, keeping the one shown until the new one is there. */
  const reload = () => {
    setState((current) => (current.kind === 'board' ? { ...current, kept: 'loading' } : current))
    app.current.startAgain()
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
    return session.caller()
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
      await app.current.signOut('sessionExpired')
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

  /** Ticks a task, or takes the tick back: shown at once, and taken back if the backend refuses it. */
  const toggle = async (task: BoardTask) => {
    if (refusedWhileKept() || !markBusy(task, true)) {
      return
    }
    const next: BoardTask = { ...task, state: task.state === 'DONE' ? 'TODO' : 'DONE' }
    const signedOut = sinceSignIn()
    app.current.setFailure(undefined)
    replace(next)
    try {
      const saved = await app.current.sending(async () => changes.update(await caller(), next))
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
      app.current.setFailure((await failed(cause, messages.errors.updateTask)) ?? undefined)
    } finally {
      markBusy(task, false)
    }
  }

  /** Deletes the tasks at once, putting back any the backend keeps, and offers to undo the rest. */
  const remove = async (tasks: BoardTask[]) => {
    const gone = new Set(tasks.map((task) => task.id))
    app.current.setFailure(undefined)
    app.current.closeForm()
    setTasks((current) => current.filter((task) => !gone.has(task.id)))
    const signedOut = sinceSignIn()
    const outcomes = await app.current.sending(() =>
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
      app.current.setFailure(text)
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
    app.current.setFailure(undefined)
    const signedOut = sinceSignIn()
    const outcomes = await app.current.sending(() =>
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
      app.current.setFailure((await failed(cause, text)) ?? undefined)
    }
  }

  /** Stable, so that a new render of the board does not restart the undo's countdown. */
  const dismissUndo = useCallback(() => {
    undoable.current = null
    setDeleted(null)
  }, [])

  /** Forgets the backend's view at once, as a sign-out begins: no change answered later keeps it. */
  const forgetView = useCallback(() => {
    agreed.current = null
  }, [])

  /** Says a change was refused because the board shown may not be current (#272). */
  const refuse = useCallback(() => setRefused(true), [])

  /** Shows the start, as "Try again" does. */
  const showStarting = useCallback(() => setState({ kind: 'starting' }), [])

  /** Says the backend no longer serves this release. */
  const showTooOld = useCallback(() => setState({ kind: 'tooOld' }), [])

  /**
   * Shows the sign-in with this notice; without one, a sign-in already shown stays as it is, with
   * whatever it says -- "account deleted", say.
   */
  const showSignIn = useCallback(
    (notice?: SignedOutNotice) => setState((current) => (notice === undefined && current.kind === 'signedOut' ? current : { kind: 'signedOut', notice })),
    [],
  )

  /** Marks a board that may not be current as loading again, as a start over begins. */
  const markLoadingAgain = useCallback(
    () => setState((current) => (current.kind === 'board' && current.kept ? { ...current, kept: 'loading' } : current)),
    [],
  )

  /** Forgets what is left of the board of a session that has ended: the offer to undo, the refusal. */
  const forgetBoard = useCallback(() => {
    undoable.current = null
    setDeleted(null)
    setRefused(false)
  }, [])

  /** Shows the sign-in, and nothing of the board signed out of: no offer to undo, no refusal. */
  const showSignedOut = useCallback(
    (notice?: SignedOutNotice) => {
      forgetBoard()
      setState({ kind: 'signedOut', notice })
    },
    [forgetBoard],
  )

  return {
    state,
    refused,
    refuse,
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
  }
}

/** The board, as the other parts of the app are handed it (#735). */
export type BoardPart = ReturnType<typeof useBoard>
