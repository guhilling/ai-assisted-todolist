/**
 * The app shell: session and board state, and the composition of the pieces that render them.
 *
 * The wire lives in `api.ts` and the due-date words in `dates.ts`, so what remains here is
 * state and the decisions that depend on more than one piece of it.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import './App.css'
import {
  AttachmentRefusedError,
  attachmentLink,
  thumbnailLink,
  apiBaseUrl,
  authLogoutUrl,
  deleteTask,
  BackendPausedError,
  deleteAccount,
  fetchAuthProviders,
  fetchEnvironmentName,
  fetchCurrentUser,
  fetchTasks,
  NotDatedBackError,
  postTask,
  putTask,
  removeAttachment,
  RequestError,
  restoreTask,
  SessionExpiredError,
  uploadAttachment,
  type Attachment,
  type AuthProvidersResponse,
  type CurrentUser,
  type Task,
  type TaskInput,
  type TaskState,
} from './api'
import { rememberAccountDeleted, takeAccountDeleted } from './accountDeleted'
import AccountMenu from './components/AccountMenu'
import AddTaskRow from './components/AddTaskRow'
import type { AttachmentActions, UploadOutcome } from './components/AttachmentList'
import type { TaskEdit } from './components/TaskEditor'
import CompletedSection from './components/CompletedSection'
import FilePreview, { type PreviewedFile } from './components/FilePreview'
import LegalFooter from './components/LegalFooter'
import Paused from './components/Paused'
import SignedOut from './components/SignedOut'
import ColourLegend from './components/ColourLegend'
import { coloursExplained, rememberColoursExplained } from './coloursExplained'
import TaskSection from './components/TaskSection'
import UserAvatar from './components/UserAvatar'
import UndoToast from './components/UndoToast'
import WeekView from './components/WeekView'
import { rememberBoardView, rememberedBoardView, type BoardView } from './boardView'
import { bucketOf, sectionWeekday, todayIso, type DueBucket } from './dates'
import { compareCompleted, compareOpen } from './importance'
import { useI18n } from './i18n/context'
import { describeFailure } from './i18n/failures'
import type { Messages } from './i18n/messages'
import { I18nProvider } from './i18n/I18nProvider'
import { REQUESTS_AT_ONCE, settledInTurn } from './settledInTurn'

/**
 * The dated sections, in the order they appear. `Completed` is handled separately. A section's
 * title is its bucket's word in the catalogue (#203).
 */
const sections: { bucket: DueBucket; overdue?: boolean }[] = [
  { bucket: 'overdue', overdue: true },
  { bucket: 'today' },
  { bucket: 'tomorrow' },
  { bucket: 'thisWeek' },
  { bucket: 'later' },
]

/**
 * A link that shows a file. Here rather than in the board, so it is one function for the app's
 * lifetime and a preview asks for its link once, not on every render of the board.
 */
const linkToAttachment = (taskId: Task['id'], attachmentId: Attachment['id'], thumbnail: boolean) =>
  thumbnail ? thumbnailLink(taskId, attachmentId) : attachmentLink(taskId, attachmentId)

/** The app, speaking the visitor's language to everything in it (#203). */
function App() {
  return (
    <I18nProvider>
      <Board />
    </I18nProvider>
  )
}

/** A failed request, not yet put into words, and what to say when it has none of its own. */
type Failure = { cause: unknown; fallback: keyof Messages['failures'] }

/** Says what failed, in the language spoken as it renders; nothing while nothing has. */
function ErrorBanner({ error }: Readonly<{ error: Failure | null }>) {
  const { language, messages } = useI18n()
  return error ? (
    <p className="error-banner" role="status" aria-live="polite">
      {describeFailure(error.cause, messages.failures[error.fallback], messages, language)}
    </p>
  ) : null
}

/**
 * The page without a session: why there is none, when there is a reason to say, and then the
 * sign-in -- or, while the environment is down, the page that says so.
 */
function SignedOutPage({
  error,
  sessionExpired,
  accountDeleted,
  paused,
  providers,
}: Readonly<{
  error: Failure | null
  sessionExpired: boolean
  accountDeleted: boolean
  paused: { environmentName: string | null } | undefined
  providers: AuthProvidersResponse
}>) {
  const { messages } = useI18n()
  return (
    <main className="app">
      <ErrorBanner error={error} />
      {sessionExpired ? (
        <p className="session-notice" role="status" aria-live="polite">
          {messages.board.sessionExpired}
        </p>
      ) : null}
      {accountDeleted ? (
        <p className="session-notice" role="status" aria-live="polite">
          {messages.account.deleted}
        </p>
      ) : null}
      {paused ? <Paused environmentName={paused.environmentName} /> : <SignedOut providers={providers} apiBaseUrl={apiBaseUrl} />}
      <LegalFooter />
    </main>
  )
}

/** Everything the app shows: the signed-out and paused pages, and the board. */
function Board() {
  const { messages, locale } = useI18n()
  const [tasks, setTasks] = useState<Task[]>([])
  const [providers, setProviders] = useState<AuthProvidersResponse>({ enabled: false, providers: [] })
  // While the environment is down, the name it gives itself, or null; undefined while it is up.
  const [paused, setPaused] = useState<{ environmentName: string | null } | undefined>(undefined)
  const [currentUser, setCurrentUser] = useState<CurrentUser | null>(null)
  // What failed, not yet put into words: the banner says it in whatever language is spoken when it
  // renders, so switching language translates a banner already on screen too.
  const [error, setError] = useState<Failure | null>(null)
  const [sessionExpired, setSessionExpired] = useState(false)
  // Read once on mount: the sign-out after deleting an account comes back here (#213), and so does
  // Apple's callback (#635), or, where Apple was turned away, the person still signed in.
  const [accountDeleted, setAccountDeleted] = useState(takeAccountDeleted)
  // The note as the page found it, for the first load to judge whether the deletion happened.
  const deletionAsked = useRef(accountDeleted)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  /** The offer to undo: the tasks it would put back, and its number, by which the toast is keyed. */
  const [deleted, setDeleted] = useState<{ tasks: Task[]; offer: number } | null>(null)
  const [previewed, setPreviewed] = useState<(PreviewedFile & { taskId: Task['id']; attachmentId: Attachment['id'] }) | null>(null)
  const closePreview = useCallback(() => setPreviewed(null), [])
  /** Which open was asked for last: only its link may become the preview, whatever answers first. */
  const opening = useRef(0)

  /**
   * Read once per mount rather than per render, so a board left open overnight does not
   * reshuffle itself mid-interaction. A stale "Today" heading is a smaller surprise than rows
   * moving under the pointer.
   */
  const [today] = useState(() => todayIso())

  /** Whether the colours still need explaining: until dismissed once, in this browser (#335). */
  const [explainColours, setExplainColours] = useState(() => !coloursExplained())
  /** The list or the week (#728), as this browser chose last. */
  const [view, setView] = useState<BoardView>(rememberedBoardView)
  /** Whether the add form is open: the view stays while it is, as switching would empty it (#728). */
  const [adding, setAdding] = useState(false)
  const chooseView = (chosen: BoardView) => {
    rememberBoardView(chosen)
    setView(chosen)
  }
  const openTasks = useMemo(
    () =>
      [...tasks]
        .filter((task) => task.state !== 'DONE')
        .sort(compareOpen),
    [tasks],
  )

  const completedTasks = useMemo(
    () => [...tasks].filter((task) => task.state === 'DONE').sort(compareCompleted),
    [tasks],
  )

  /**
   * Reports a failed request. A session that has ended is not a failure of the request that
   * noticed it, so it signs the board out and says why, instead of showing an error message.
   */
  const reportFailure = (failure: unknown, fallback: keyof Messages['failures']) => {
    if (failure instanceof SessionExpiredError) {
      setError(null)
      setSessionExpired(true)
      setCurrentUser(null)
      return
    }
    setError({ cause: failure, fallback })
  }

  useEffect(() => {
    /**
     * Loaded on its own, not alongside the session probe.
     *
     * The signed-out page is nothing but this list, and `/api/auth/me` is slow on a cold
     * backend because the first authenticated request triggers OIDC discovery. Waiting for
     * both left the sign-in button missing for seconds on a fresh deployment.
     */
    const loadProviders = async () => {
      try {
        const authProviders = await fetchAuthProviders()
        if (authProviders) {
          setProviders(authProviders)
        }
      } catch (error_) {
        if (error_ instanceof BackendPausedError) {
          setPaused({ environmentName: await fetchEnvironmentName() })
        }
        // Anything else: nothing depends on this, and the page says sign-in is unconfigured.
      }
    }

    const loadSession = async () => {
      try {
        const user = await fetchCurrentUser()
        setCurrentUser(user)

        if (!user) {
          return
        }
        if (deletionAsked.current) {
          // Still signed in, so nothing was deleted (#635): Apple turned away, another Apple ID,
          // or a deletion that failed at the callback. Said once, and no note for a later
          // signed-out page.
          setAccountDeleted(false)
          reportFailure(new RequestError('deleteAccount'), 'deleting')
        }

        setTasks(await fetchTasks())
      } catch (loadError) {
        reportFailure(loadError, 'loading')
      } finally {
        setLoading(false)
      }
    }

    void loadProviders()
    void loadSession()
  }, [])

  /**
   * The files this board has removed (#431), so that an answer given before a removal does not
   * bring one back.
   */
  const removedAttachments = useRef(new Set<Attachment['id']>())

  /**
   * Shows what a save says of a task, keeping the files the board has and adding those the answer
   * lists that it has not removed (#431): a file confirmed while the save was on its way is not in
   * an answer the backend gave before it, and one attached in another tab is only in the answer.
   */
  const showSaved = (saved: Task) =>
    setTasks((current) =>
      current.map((task) => {
        if (task.id !== saved.id) {
          return task
        }
        const shown = task.attachments ?? []
        const added = (saved.attachments ?? []).filter(
          (attachment) =>
            !removedAttachments.current.has(attachment.id) && !shown.some((kept) => kept.id === attachment.id),
        )
        return { ...saved, attachments: [...shown, ...added] }
      }),
    )

  /**
   * Each task's saves still on their way (#431): the end of its queue, how many wait in it, the task
   * as the server last said it was, and whether it is being deleted. A task no save is on its way
   * for has none.
   */
  const saveQueues = useRef(
    new Map<Task['id'], { end: Promise<void>; waiting: number; confirmed: Task; deleted: boolean }>(),
  )

  /**
   * Sends a task's saves one after another (#431), each once the one before it has its answer, so
   * the server applies them in the order they were made: two PUTs on their way at once may be
   * applied the other way round, and the board would then show what the server does not hold.
   *
   * Only the last one queued has a say on the board. Its answer is shown; its failure rolls the task
   * back to what the server last said and is reported. An earlier one's answer is passed over and
   * its failure kept quiet, since the save after it sends the whole task as the board shows it --
   * unless the session has ended, which is said at once. A task being deleted sends none of the
   * saves still waiting and is quiet about the one on its way, which the server may refuse for
   * the task being gone.
   *
   * @param shown the task as the board shows it, which is the server's when no save is on its way
   * @returns whether this save went through
   */
  const queueSave = async (shown: Task, sent: Task) => {
    const queue = saveQueues.current.get(shown.id) ?? {
      end: Promise.resolve(),
      waiting: 0,
      confirmed: shown,
      deleted: false,
    }
    saveQueues.current.set(shown.id, queue)
    queue.waiting += 1
    const turn = queue.end
    let done = () => {}
    queue.end = new Promise((resolve) => {
      done = resolve
    })
    await turn
    try {
      if (queue.deleted) {
        return false
      }
      const saved = await putTask(sent)
      queue.confirmed = saved
      if (queue.waiting === 1) {
        showSaved(saved)
      }
      return true
    } catch (updateError) {
      if (queue.waiting === 1 && !queue.deleted) {
        showSaved(queue.confirmed)
        reportFailure(updateError, 'updating')
      } else if (updateError instanceof SessionExpiredError) {
        reportFailure(updateError, 'updating')
      }
      return false
    } finally {
      queue.waiting -= 1
      if (queue.waiting === 0) {
        saveQueues.current.delete(shown.id)
      }
      done()
    }
  }

  /**
   * Saves a tick or an untick, showing it before the server has agreed. A task is open or done
   * (#334), so those are the only states the board sets.
   *
   * Ticking a checkbox has to feel immediate, and a round trip does not. The task is put back as
   * the server last had it if the save fails, so a rejected change never leaves the board claiming
   * something untrue; a tick made while another is on its way waits for it ({@link queueSave}).
   */
  const saveState = async (task: Task, nextState: Extract<TaskState, 'TODO' | 'DONE'>) => {
    setError(null)
    showSaved({ ...task, state: nextState })
    await queueSave(task, { ...task, state: nextState })
  }

  /**
   * Saves an edit, waiting for the server rather than showing it first.
   *
   * Unlike a tick, an edit is a form someone has just filled in, so a moment's "Saving…" is
   * expected -- and keeping the form open until the server agrees means a refused edit leaves
   * what was typed in place to correct, instead of rolling the row back and losing it. It waits
   * for a tick still on its way, as a tick does.
   */
  const editTask = async (task: Task, changes: TaskEdit) => {
    setError(null)
    return queueSave(task, { ...task, ...changes })
  }

  const toggleDone = (task: Task) => void saveState(task, task.state === 'DONE' ? 'TODO' : 'DONE')

  /**
   * Deletes one task, putting the row back if the server refuses. Says whether it went.
   *
   * The rollback uses the updater form rather than a captured `tasks`, because clearing the
   * completed section calls this for several tasks at once, and a captured array would be a
   * render behind for all but the first.
   */
  const deleteOne = async (task: Task) => {
    setTasks((current) => current.filter((candidate) => candidate.id !== task.id))
    const saves = saveQueues.current.get(task.id)
    if (saves) {
      saves.deleted = true
    }

    try {
      await deleteTask(task)
      return true
    } catch (deleteError) {
      // A save passed over meanwhile stays unsent, a shortcut taken on purpose: the row comes back
      // as it was deleted, and the next tick or edit saves it whole.
      if (saves) {
        saves.deleted = false
      }
      setTasks((current) => [...current, task])
      reportFailure(deleteError, 'deleting')
      return false
    }
  }

  /**
   * Offers to put `tasks` back. A delete while an offer stands joins it, and each offer has a
   * number of its own, so that the toast starts its countdown afresh (#426): the first task's undo
   * was otherwise lost without a word, and the second's cut to what was left of the first's.
   */
  const offerUndo = (tasks: Task[]) =>
    setDeleted((current) => ({ tasks: [...(current?.tasks ?? []), ...tasks], offer: (current?.offer ?? 0) + 1 }))

  const removeTask = async (task: Task) => {
    setError(null)
    if (await deleteOne(task)) {
      offerUndo([task])
    }
  }

  const clearCompleted = async () => {
    setError(null)
    // A few at a time, inside the API's burst (#607): each deletion stands on its own, and the
    // undo offers those that went.
    const outcomes = await settledInTurn(completedTasks, REQUESTS_AT_ONCE, async (task) =>
      (await deleteOne(task)) ? task : null,
    )
    const gone = outcomes
      .map((outcome) => (outcome.status === 'fulfilled' ? outcome.value : null))
      .filter((task): task is Task => task !== null)
    if (gone.length > 0) {
      offerUndo(gone)
    }
  }

  /** Stable, so that a re-render of the board does not restart the undo countdown. */
  const dismissUndo = useCallback(() => setDeleted(null), [])

  const restoreDeleted = async (tasksToRestore: Task[]) => {
    setDeleted(null)
    setError(null)

    // Each restore stands on its own (#426): what came back is shown, whatever another one did. An
    // expired session is the failure said first, since it signs out; then a task that did not come
    // back at all, before one only left dated today.
    const outcomes = await settledInTurn(tasksToRestore, REQUESTS_AT_ONCE, (task) => restoreTask(task, today))
    const restored: Task[] = []
    const lost: unknown[] = []
    const notDatedBack: unknown[] = []
    for (const outcome of outcomes) {
      if (outcome.status === 'fulfilled') {
        restored.push(outcome.value)
      } else if (outcome.reason instanceof NotDatedBackError) {
        restored.push(outcome.reason.task)
        // Said as itself, unless the session it failed on has gone.
        notDatedBack.push(outcome.reason.cause instanceof SessionExpiredError ? outcome.reason.cause : outcome.reason)
      } else {
        lost.push(outcome.reason)
      }
    }
    if (restored.length > 0) {
      setTasks((current) => [...current, ...restored])
    }
    const failures = [...lost, ...notDatedBack]
    if (failures.length > 0) {
      reportFailure(failures.find((failure) => failure instanceof SessionExpiredError) ?? failures[0], 'restoring')
    }
  }

  /** Sets a task's files, leaving everything else about it as the board has it. */
  const setAttachments = (taskId: Task['id'], change: (current: Attachment[]) => Attachment[]) =>
    setTasks((current) =>
      current.map((candidate) =>
        candidate.id === taskId ? { ...candidate, attachments: change(candidate.attachments ?? []) } : candidate,
      ),
    )

  /**
   * What the rows and the editor do with files (#204). Opening shows the file's large preview
   * (#586), through a link asked for only on the click, because a link works for minutes and a
   * board stays open for hours.
   */
  const attachmentActions: AttachmentActions = {
    link: linkToAttachment,
    open: (task, attachment) => {
      setError(null)
      const asked = ++opening.current
      attachmentLink(task.id, attachment.id)
        .then((url) => {
          if (asked === opening.current) {
            setPreviewed({ taskId: task.id, attachmentId: attachment.id, fileName: attachment.fileName, contentType: attachment.contentType, url })
          }
        })
        .catch((openError: unknown) => {
          if (asked === opening.current) {
            reportFailure(openError, 'loading')
          }
        })
    },
    remove: (task, attachment) => {
      setError(null)
      removeAttachment(task.id, attachment.id)
        .then(() => {
          removedAttachments.current.add(attachment.id)
          setAttachments(task.id, (current) => current.filter((kept) => kept.id !== attachment.id))
        })
        .catch((removeError: unknown) => reportFailure(removeError, 'deleting'))
    },
    upload: async (task, file, onProgress): Promise<UploadOutcome> => {
      try {
        const attachment = await uploadAttachment(task.id, file, onProgress)
        setAttachments(task.id, (current) => [...current, attachment])
        return { ok: true }
      } catch (uploadError) {
        if (uploadError instanceof AttachmentRefusedError) {
          return { refusal: uploadError.refusal }
        }
        if (uploadError instanceof SessionExpiredError) {
          reportFailure(uploadError, 'saving')
        }
        return { failed: true }
      }
    },
  }

  /**
   * Deletes the account (#213), then signs out by navigating to the sign-out, which ends the
   * session the backend still holds and comes back to the signed-out page. An account signed in
   * with Apple goes to Apple's sign-in instead (#635), whose callback deletes it and comes back
   * signed out; the note is left for that page too, and is dropped unseen if the person comes back
   * still signed in, having turned Apple away.
   */
  const deleteMyAccount = async () => {
    setError(null)
    try {
      const confirmAtApple = await deleteAccount()
      rememberAccountDeleted()
      window.location.assign(confirmAtApple ?? authLogoutUrl)
      return true
    } catch (deleteError) {
      reportFailure(deleteError, 'deleting')
      return false
    }
  }

  /** Returns the task as created, or false, so the add row knows whether to clear itself and where its files go. */
  const addTask = async (input: TaskInput) => {
    setSaving(true)
    setError(null)

    try {
      const created = await postTask(input)
      setTasks((current) => [...current, created])
      return created
    } catch (saveError) {
      reportFailure(saveError, 'saving')
      return false
    } finally {
      setSaving(false)
    }
  }

  if (!currentUser) {
    return (
      <SignedOutPage
        error={error}
        sessionExpired={sessionExpired}
        accountDeleted={accountDeleted}
        paused={paused}
        providers={providers}
      />
    )
  }

  const addRow = (
    <AddTaskRow today={today} saving={saving} onAdd={addTask} attachments={attachmentActions} onOpenChange={setAdding} />
  )
  const legend =
    explainColours && openTasks.length > 0 ? (
      <ColourLegend
        onDismiss={() => {
          rememberColoursExplained()
          setExplainColours(false)
        }}
      />
    ) : null
  const viewSwitch = (
    <div className="view-switch" role="group" aria-label={messages.views.label}>
      {(
        [
          ['list', messages.views.list],
          ['week', messages.views.week],
        ] as const
      ).map(([choice, label]) => (
        <button
          key={choice}
          type="button"
          className={view === choice ? 'chip chip--active' : 'chip'}
          aria-pressed={view === choice}
          disabled={adding}
          onClick={() => chooseView(choice)}
        >
          {label}
        </button>
      ))}
    </div>
  )

  return (
    <main className={view === 'week' ? 'app app--week' : 'app'}>
      <header className="app-header">
        <h1 className="app-title">TaskFest</h1>
        <div className="app-identity">
          <UserAvatar email={currentUser.email} name={currentUser.name} pictureUrl={currentUser.pictureUrl} />
          <span className="app-email">{currentUser.name ?? currentUser.email}</span>
          <AccountMenu email={currentUser.email} logoutUrl={authLogoutUrl} onDelete={deleteMyAccount} />
        </div>
      </header>

      <ErrorBanner error={error} />

      {/*
        * Nothing is interactive until the board has arrived. The list request replaces the
        * whole array when it resolves, so anything added or ticked while it was still in
        * flight was silently thrown away -- which a slow backend made easy to hit and mock
        * driven tests, answering instantly, could never show.
        */}
      {loading ? (
        <p className="board-note">{messages.board.loading}</p>
      ) : (
        <>
          {view === 'week' ? (
            <WeekView
              tasks={tasks}
              today={today}
              addRow={addRow}
              viewSwitch={viewSwitch}
              legend={legend}
              onToggleDone={toggleDone}
              onDelete={removeTask}
              onClearCompleted={() => void clearCompleted()}
              onEdit={editTask}
              attachments={attachmentActions}
            />
          ) : (
            <>
              <div className="week-bar">{viewSwitch}</div>
              {addRow}
              {legend}
              {sections.map((section) => (
                <TaskSection
                  key={section.bucket}
                  title={messages.sections[section.bucket]}
                  weekday={sectionWeekday(section.bucket, today, locale)}
                  overdue={section.overdue}
                  today={today}
                  tasks={openTasks.filter((task) => bucketOf(task.dueDate, today) === section.bucket)}
                  onToggleDone={toggleDone}
                  onDelete={removeTask}
                  onEdit={editTask}
                  attachments={attachmentActions}
                />
              ))}

              <CompletedSection
                tasks={completedTasks}
                today={today}
                onToggleDone={toggleDone}
                onDelete={removeTask}
                onClear={clearCompleted}
                attachments={attachmentActions}
              />
            </>
          )}

          {tasks.length === 0 ? <p className="board-note">{messages.board.empty}</p> : null}
        </>
      )}


      {previewed ? (
        <FilePreview
          key={previewed.url}
          file={previewed}
          link={() =>
            attachmentLink(previewed.taskId, previewed.attachmentId).catch((linkError: unknown) => {
              // A session that has ended is the board's to report, as on every other request.
              if (linkError instanceof SessionExpiredError) {
                closePreview()
                reportFailure(linkError, 'loading')
              }
              throw linkError
            })
          }
          onClose={closePreview}
        />
      ) : null}
      {deleted ? (
        <UndoToast
          key={deleted.offer}
          count={deleted.tasks.length}
          onUndo={() => void restoreDeleted(deleted.tasks)}
          onDismiss={dismissUndo}
        />
      ) : null}
      <LegalFooter />
    </main>
  )
}

export default App
