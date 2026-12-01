import { act, render, screen, userEvent, waitFor } from '@testing-library/react-native'
import type { Push, PushToken } from './push'
import { TaskFestApp, type Dependencies } from './TaskFestApp'
import { foreground, memorySessions, qa, reminding } from './testing'
import { variants, type Variant } from './variants'

jest.mock('./DueDatePicker', () => ({ DueDatePicker: () => null }))

const { session, water, rent, scheduler } = reminding
const OFFER = 'Get notified about due and changed tasks?'
/** Who the app registers as: the app session, at qa's backend. */
const caller = { baseUrl: qa.apiBaseUrl, token: session.token }

/** Push as the app sees it, with the platform's events for the test to fire. */
function pushing() {
  const listeners = {
    token: new Set<(token: PushToken) => void>(),
    arrival: new Set<() => void>(),
    opened: new Set<() => void>(),
  }
  const subscribe = <T,>(set: Set<T>) => (listener: T) => {
    set.add(listener)
    return () => void set.delete(listener)
  }
  const push = {
    register: jest.fn().mockResolvedValue(undefined),
    onTokenChange: jest.fn(subscribe(listeners.token)),
    onArrival: jest.fn(subscribe(listeners.arrival)),
    onOpened: jest.fn(subscribe(listeners.opened)),
  } satisfies Push
  const fire = (set: Set<(...args: never[]) => void>, ...args: unknown[]) =>
    act(async () => set.forEach((listener) => (listener as (...each: unknown[]) => void)(...args)))
  return {
    push,
    newToken: (token: PushToken) => fire(listeners.token, token),
    arrive: () => fire(listeners.arrival),
    tap: () => fire(listeners.opened),
    listening: () => listeners.token.size + listeners.arrival.size + listeners.opened.size,
  }
}

async function start(overrides: Partial<Dependencies> = {}, variant: Variant = qa) {
  const deps = reminding.dependencies(overrides)
  const view = await render(<TaskFestApp variant={variant} language="en" dependencies={deps} />)
  await screen.findByText('Water the plants')
  return { deps, view, user: userEvent.setup() }
}

describe('registering the phone for push (#277)', () => {
  it('registers as the app session once the board has loaded', async () => {
    const { push } = pushing()
    await start({ push })

    await waitFor(() => expect(push.register).toHaveBeenCalledWith(caller))
  })

  it('registers again at every load, which sends only what is new', async () => {
    const comeBack = foreground()
    const { push } = pushing()
    const { deps } = await start({ push })
    await waitFor(() => expect(push.register).toHaveBeenCalledTimes(1))

    await comeBack()

    await waitFor(() => expect(deps.fetchTasks).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(push.register).toHaveBeenCalledTimes(2))
  })

  it('registers once the offer is taken and the phone allows it', async () => {
    const { push } = pushing()
    const reminders = scheduler('undetermined')
    const { user } = await start({ push, reminders })
    push.register.mockClear()

    await user.press(await screen.findByRole('button', { name: 'Turn on' }))

    await waitFor(() => expect(push.register).toHaveBeenCalledWith(caller))
  })

  it('registers a new token the platform hands over', async () => {
    const { push, newToken } = pushing()
    await start({ push })
    push.register.mockClear()

    await newToken({ type: 'ios', data: 'new-token' })

    await waitFor(() => expect(push.register).toHaveBeenCalledWith(caller, { type: 'ios', data: 'new-token' }))
  })

  it('registers no new token while signed out', async () => {
    const { push, newToken } = pushing()
    await render(
      <TaskFestApp variant={qa} language="en" dependencies={reminding.dependencies({ push, sessions: memorySessions(null) })} />,
    )
    await screen.findByRole('button', { name: 'Sign in with TaskFest test account' })

    await newToken({ type: 'ios', data: 'new-token' })

    expect(push.register).not.toHaveBeenCalled()
  })

  it('carries on, saying nothing, when the phone could not be registered', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    const { push } = pushing()
    push.register.mockRejectedValue(new Error('no Firebase'))
    await start({ push })

    await waitFor(() => expect(console.warn).toHaveBeenCalledWith('This phone could not be registered for push', expect.any(Error)))
    expect(screen.getByText('Water the plants')).toBeOnTheScreen()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('does nothing about push in the dev build, which has none', async () => {
    const { push, newToken, arrive, listening } = pushing()
    const { deps } = await start({ push }, variants.dev)

    await newToken({ type: 'ios', data: 'new-token' })
    await arrive()

    expect(push.register).not.toHaveBeenCalled()
    expect(listening()).toBe(0)
    expect(deps.fetchTasks).toHaveBeenCalledTimes(1)
  })

  it('lets the platform’s events go when the app goes', async () => {
    const { push, listening } = pushing()
    const { view } = await start({ push })
    expect(listening()).toBe(3)

    await view.unmount()

    expect(listening()).toBe(0)
  })
})

describe('a push arriving or tapped (#277)', () => {
  it('reloads the board, and schedules the reminders anew, when one arrives in the foreground', async () => {
    const { push, arrive } = pushing()
    const reminders = scheduler('granted')
    const fetchTasks = jest.fn().mockResolvedValueOnce([water, rent]).mockResolvedValue([rent])
    await start({ push, reminders, fetchTasks })
    await waitFor(() => expect(reminders.replace).toHaveBeenCalled())

    await arrive()

    await waitFor(() => expect(screen.queryByText('Water the plants')).toBeNull())
    expect(fetchTasks).toHaveBeenCalledTimes(2)
    expect(reminders.replace).toHaveBeenLastCalledWith([])
  })

  it('reloads the board when one is tapped', async () => {
    const { push, tap } = pushing()
    const { deps } = await start({ push })

    await tap()

    await waitFor(() => expect(deps.fetchTasks).toHaveBeenCalledTimes(2))
  })

  it('leaves a form open as it is, as the return to the foreground does', async () => {
    const { push, arrive } = pushing()
    const { deps, user } = await start({ push })

    await user.press(screen.getByRole('button', { name: 'Add a task' }))
    await arrive()

    expect(screen.getByTestId('task-form')).toBeOnTheScreen()
    expect(deps.fetchTasks).toHaveBeenCalledTimes(1)
  })
})

describe('the offer of notifications, with push (#277)', () => {
  it('is made though nothing is due, as changes on other devices come regardless', async () => {
    const { push } = pushing()
    // Overdue only: the board's to show, never reminded of.
    const fetchTasks = jest.fn().mockResolvedValue([rent])
    await render(
      <TaskFestApp variant={qa} language="en" dependencies={reminding.dependencies({ push, reminders: scheduler('undetermined'), fetchTasks })} />,
    )

    expect(await screen.findByText(OFFER)).toBeOnTheScreen()
  })

  it('says what comes: the reminders, and which task changed elsewhere', async () => {
    const { push } = pushing()
    await start({ push, reminders: scheduler('undetermined') })

    expect(await screen.findByText(OFFER)).toBeOnTheScreen()
    expect(
      screen.getByText(
        "At 08:00 on days tasks are due, and at a task's time if it has one: how many, not which. And when a task changes on another of your devices: which one. If your phone asks next, allow it.",
      ),
    ).toBeOnTheScreen()
  })
})

describe('a push held back, and a push tapped from the background (#277)', () => {
  it('reloads the board once the form held back a push that arrived over it', async () => {
    const { push, arrive } = pushing()
    const { deps, user } = await start({ push })

    await user.press(screen.getByRole('button', { name: 'Add a task' }))
    await arrive()
    expect(deps.fetchTasks).toHaveBeenCalledTimes(1)
    await user.press(screen.getByRole('button', { name: 'Cancel' }))

    await waitFor(() => expect(deps.fetchTasks).toHaveBeenCalledTimes(2))
  })

  it('reloads the board once a change on its way held back a push', async () => {
    const { push, arrive } = pushing()
    let answer: (task: unknown) => void = () => undefined
    const update = jest.fn(() => new Promise((resolve) => (answer = resolve)))
    const { deps, user } = await start({
      push,
      changes: { create: jest.fn(), update: update as never, remove: jest.fn(), restore: jest.fn() },
    })

    await user.press(screen.getByRole('checkbox', { name: 'Mark "Water the plants" as done' }))
    await arrive()
    expect(deps.fetchTasks).toHaveBeenCalledTimes(1)
    await act(async () => answer({ ...water, state: 'DONE' }))

    await waitFor(() => expect(deps.fetchTasks).toHaveBeenCalledTimes(2))
  })

  it('reloads once, not twice, when a tap brings the app back to the foreground', async () => {
    const comeBack = foreground()
    const { push, tap } = pushing()
    const { deps } = await start({ push })

    await comeBack()
    await tap()

    await waitFor(() => expect(deps.fetchTasks).toHaveBeenCalledTimes(2))
    await act(async () => undefined)
    expect(deps.fetchTasks).toHaveBeenCalledTimes(2)
  })

  it('reloads once, whichever of the two the phone says first', async () => {
    const comeBack = foreground()
    const { push, tap } = pushing()
    const { deps } = await start({ push })

    await tap()
    await comeBack()

    await waitFor(() => expect(deps.fetchTasks).toHaveBeenCalledTimes(2))
    await act(async () => undefined)
    expect(deps.fetchTasks).toHaveBeenCalledTimes(2)
  })

  it('reloads for a tap long after the app came back, as on Android’s shade over the open app', async () => {
    const comeBack = foreground()
    const { push, tap } = pushing()
    let clock = reminding.NOW
    const { deps } = await start({ push, now: () => clock })

    await comeBack()
    await waitFor(() => expect(deps.fetchTasks).toHaveBeenCalledTimes(2))
    clock += 60_000
    await tap()

    await waitFor(() => expect(deps.fetchTasks).toHaveBeenCalledTimes(3))
  })
})
