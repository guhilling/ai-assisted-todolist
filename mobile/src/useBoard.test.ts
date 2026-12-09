import { act, renderHook } from '@testing-library/react-native'
import { SignedOutError, TimedOutError, type BoardTask } from './api'
import { BASE, dependencies, later, memoryBoard, memorySessions, NOW, rent, session, tasks, water } from './testing'
import { KeptBoardShownError, useBoard, type BoardApp, type BoardDependencies } from './useBoard'
import { noPreviews } from './previews'
import { useSession } from './useSession'
import { catalogues } from './web'

/**
 * The board part of the app (#735): loading the board, keeping the backend's view of it on the
 * phone (#272), refusing a change while it may be out of date, and the changes with their undo.
 */

const messages = catalogues.en

function deps(overrides: Partial<BoardDependencies> = {}): BoardDependencies {
  return { ...dependencies(), previews: noPreviews, baseUrl: BASE, messages, ...overrides }
}

function appStandIn(overrides: Partial<BoardApp> = {}): BoardApp & { [K in keyof BoardApp]: jest.Mock } {
  return {
    signOut: jest.fn().mockResolvedValue(undefined),
    startAgain: jest.fn(),
    loaded: jest.fn(),
    sending: jest.fn((change: () => Promise<unknown>) => change()),
    setFailure: jest.fn(),
    closeForm: jest.fn(),
    ...overrides,
  } as never
}

/** The board part with the session part it is handed, as the app puts them together. */
async function hook(given: BoardDependencies = deps(), app: BoardApp = appStandIn()) {
  const rendered = await renderHook(() => {
    const { session: part } = useSession({ ...given, provider: { signIn: jest.fn() }, appSessions: { start: jest.fn(), end: jest.fn() }, deleteAccount: jest.fn() })
    return { board: useBoard(part, given, app), session: part }
  })
  return () => rendered.result.current
}

/** The board shown, once it is one. */
function shownTasks(current: ReturnType<Awaited<ReturnType<typeof hook>>>) {
  const { state } = current.board
  return state.kind === 'board' ? state.tasks : null
}

beforeEach(() => jest.spyOn(console, 'warn').mockImplementation(() => undefined))
afterEach(() => jest.restoreAllMocks())

describe('loading the board (#735)', () => {
  it('shows the session’s board, keeps it on the phone, and says it loaded', async () => {
    const keptBoard = memoryBoard(null)
    const app = appStandIn()
    const part = await hook(deps({ keptBoard }), app)

    await act(() => part().board.showBoard(session))

    expect(shownTasks(part())).toEqual(tasks)
    expect(keptBoard.current()).toMatchObject({ account: 'ada@example.com', savedAt: NOW, tasks })
    expect(app.loaded).toHaveBeenCalledWith(session, expect.any(Function))
  })

  it('leaves the board to the latest load, whichever answers last (#432)', async () => {
    const first = later<BoardTask[]>()
    const fetchTasks = jest.fn().mockReturnValueOnce(first.promise).mockResolvedValue([water])
    const part = await hook(deps({ fetchTasks }))

    const older = part().board.showBoard(session)
    await act(() => part().board.showBoard(session))
    first.answer(tasks)
    await act(() => older)

    expect(shownTasks(part())).toEqual([water])
  })

  it('keeps a board shown, marked as maybe out of date, when a load fails', async () => {
    const fetchTasks = jest.fn().mockResolvedValueOnce(tasks).mockRejectedValue(new Error('offline'))
    const part = await hook(deps({ fetchTasks }))
    await act(() => part().board.showBoard(session))

    await act(() => part().board.showBoard(session))

    expect(part().board.state).toMatchObject({ kind: 'board', kept: 'failed' })
  })

  it('signs out when the backend says the session has ended', async () => {
    const app = appStandIn()
    const part = await hook(deps({ fetchTasks: jest.fn().mockRejectedValue(new SignedOutError()) }), app)

    await act(() => part().board.showBoard(session))

    expect(app.signOut).toHaveBeenCalledWith('sessionExpired')
  })

  it('drops a board answered after a sign-out (#428)', async () => {
    const answer = later<BoardTask[]>()
    const part = await hook(deps({ fetchTasks: jest.fn().mockReturnValue(answer.promise) }))

    const loading = part().board.showBoard(session)
    await act(() => part().session.signOut({ endAtBackend: false, atOnce: () => undefined, then: async () => part().board.showSignedOut() }))
    answer.answer(tasks)
    await act(() => loading)

    expect(part().board.state).toEqual({ kind: 'signedOut', notice: undefined })
  })
})

describe('the board kept on the phone (#272)', () => {
  const keptBoard = () => memoryBoard({ account: 'ada@example.com', savedAt: NOW - 1000, tasks: [water] })

  it('is shown at the start while the current one loads', async () => {
    const part = await hook(deps({ keptBoard: keptBoard() }))

    await act(() => part().board.showKept())

    expect(part().board.state).toMatchObject({ kind: 'board', tasks: [water], kept: 'loading' })
  })

  it('is not shown for another account', async () => {
    const part = await hook(deps({ keptBoard: keptBoard(), sessions: memorySessions({ ...session, email: 'bea@example.com' }) }))

    await act(() => part().board.showKept())

    expect(part().board.state).toEqual({ kind: 'starting' })
  })

  it('takes no change: the caller refuses, and the refusal is said', async () => {
    const part = await hook(deps({ keptBoard: keptBoard() }))
    await act(() => part().board.showKept())

    await expect(part().board.caller()).rejects.toBeInstanceOf(KeptBoardShownError)
    await act(async () => void expect(part().board.refusedWhileKept()).toBe(true))
    expect(part().board.refused).toBe(true)
  })
})

describe('keeping the board on the phone', () => {
  it('keeps the board when its previews cannot be tidied', async () => {
    const keptBoard = memoryBoard(null)
    const previews = { ...noPreviews, retain: jest.fn().mockRejectedValue(new Error('disk full')) }
    const part = await hook(deps({ keptBoard, previews }))

    await act(() => part().board.showBoard(session))

    expect(keptBoard.current()).toMatchObject({ tasks })
    expect(console.warn).toHaveBeenCalledWith('The kept previews could not be tidied', expect.any(Error))
  })

  it('says a change was refused while the board may not be current, when told', async () => {
    const part = await hook()

    await act(async () => part().board.refuse())

    expect(part().board.refused).toBe(true)
  })
})

describe('what a failed change leads to', () => {
  it('signs out when the session has ended, with nothing to say', async () => {
    const app = appStandIn()
    const part = await hook(deps(), app)

    await expect(part().board.failed(new SignedOutError(), 'not saved')).resolves.toBeNull()
    expect(app.signOut).toHaveBeenCalledWith('sessionExpired')
  })

  it('loads the board again after no answer in time, which may have arrived (#311)', async () => {
    const app = appStandIn()
    const part = await hook(deps(), app)

    await act(async () => void (await expect(part().board.failed(new TimedOutError(10_000), 'not saved')).resolves.toBe('not saved')))

    expect(app.startAgain).toHaveBeenCalled()
  })
})

describe('the changes', () => {
  it('ticks a task at once, and takes the tick back when the backend refuses it', async () => {
    const update = jest.fn().mockRejectedValue(new Error('refused'))
    const app = appStandIn()
    const part = await hook(deps({ changes: { ...dependencies().changes, update } }), app)
    await act(() => part().board.showBoard(session))

    await act(() => part().board.toggle(water))

    expect(shownTasks(part())).toContainEqual(water)
    expect(app.setFailure).toHaveBeenLastCalledWith(messages.errors.updateTask)
  })

  it('sends one change at a time for a task', async () => {
    const answer = later<BoardTask>()
    const update = jest.fn().mockReturnValue(answer.promise)
    const part = await hook(deps({ changes: { ...dependencies().changes, update } }))
    await act(() => part().board.showBoard(session))

    const ticking = part().board.toggle(water)
    await act(() => part().board.toggle(water))
    answer.answer({ ...water, state: 'DONE' })
    await act(() => ticking)

    expect(update).toHaveBeenCalledTimes(1)
  })

  it('deletes at once, offers to undo it, and puts the task back on undo', async () => {
    const remove = jest.fn().mockResolvedValue(undefined)
    const restore = jest.fn(async (_caller: unknown, task: BoardTask) => ({ ...task, id: 99 }))
    const part = await hook(deps({ changes: { ...dependencies().changes, remove, restore } }))
    await act(() => part().board.showBoard(session))

    await act(() => part().board.remove([rent]))
    expect(shownTasks(part())).not.toContainEqual(rent)
    expect(part().board.deleted?.tasks).toEqual([rent])

    await act(() => part().board.undo())

    expect(shownTasks(part())).toContainEqual({ ...rent, id: 99 })
    expect(part().board.deleted).toBeNull()
  })

  it('forgets the offer to undo and the refusal of a session that ran out, leaving the screen as it is', async () => {
    const part = await hook(deps({ changes: { ...dependencies().changes, remove: jest.fn().mockResolvedValue(undefined) } }))
    await act(() => part().board.showBoard(session))
    await act(() => part().board.remove([rent]))
    await act(async () => part().board.refuse())

    await act(async () => part().board.forgetBoard())

    expect(part().board.deleted).toBeNull()
    expect(part().board.refused).toBe(false)
    expect(part().board.state).toMatchObject({ kind: 'board' })
  })

  it('shows the sign-in with no offer to undo and no refusal left', async () => {
    const part = await hook(deps({ changes: { ...dependencies().changes, remove: jest.fn().mockResolvedValue(undefined) } }))
    await act(() => part().board.showBoard(session))
    await act(() => part().board.remove([rent]))
    await act(async () => part().board.refuse())
    expect(part().board.refused).toBe(true)

    await act(async () => part().board.showSignedOut('sessionExpired'))

    expect(part().board.deleted).toBeNull()
    expect(part().board.refused).toBe(false)
    expect(part().board.state).toEqual({ kind: 'signedOut', notice: 'sessionExpired' })
  })
})

describe('what the app shows', () => {
  it('keeps the sign-in as it is, with what it says, unless told otherwise', async () => {
    const part = await hook()
    await act(async () => part().board.showSignIn('accountDeleted'))

    await act(async () => part().board.showSignIn())
    expect(part().board.state).toEqual({ kind: 'signedOut', notice: 'accountDeleted' })

    await act(async () => part().board.showSignIn('signInFailed'))
    expect(part().board.state).toEqual({ kind: 'signedOut', notice: 'signInFailed' })
  })

  it('marks only a board that may not be current as loading again', async () => {
    const part = await hook()
    await act(() => part().board.showBoard(session))

    await act(async () => part().board.markLoadingAgain())

    expect(part().board.state).toMatchObject({ kind: 'board' })
    expect(part().board.state).not.toHaveProperty('kept')
  })

  it('says the backend no longer serves this release, and starts afresh when asked', async () => {
    const part = await hook()

    await act(async () => part().board.showTooOld())
    expect(part().board.state).toEqual({ kind: 'tooOld' })

    await act(async () => part().board.showStarting())
    expect(part().board.state).toEqual({ kind: 'starting' })
  })
})
