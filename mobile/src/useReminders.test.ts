import { act, renderHook } from '@testing-library/react-native'
import type { ExactAlarmOffer, ReminderPermission } from './notifications'
import type { Push, PushToken } from './push'
import { BASE, dependencies, later, memorySessions, reminding, session } from './testing'
import { usePushListeners, useReminders, type PushHandlers, type RemindersDependencies } from './useReminders'
import { useSession } from './useSession'

/**
 * The reminders with push (#735): offering the reminders and exact alarms, turning them on or
 * declining them, clearing them with the session, and registering the phone for push and hearing
 * of a push.
 */

const { scheduler } = reminding
const caller = { baseUrl: BASE, token: session.token }

/** Push as the part sees it, with the platform's events for the test to fire. */
function pushing() {
  const listeners = { token: new Set<(token: PushToken) => void>(), arrival: new Set<() => void>(), opened: new Set<() => void>() }
  const subscribe =
    <T>(set: Set<T>) =>
    (listener: T) => {
      set.add(listener)
      return () => void set.delete(listener)
    }
  const push = {
    register: jest.fn().mockResolvedValue(undefined),
    onTokenChange: jest.fn(subscribe(listeners.token)),
    onArrival: jest.fn(subscribe(listeners.arrival)),
    onOpened: jest.fn(subscribe(listeners.opened)),
  } satisfies Push
  return {
    push,
    newToken: (token: PushToken) => act(async () => listeners.token.forEach((listener) => listener(token))),
    arrive: () => act(async () => listeners.arrival.forEach((listener) => listener())),
    tap: () => act(async () => listeners.opened.forEach((listener) => listener())),
    listening: () => listeners.token.size + listeners.arrival.size + listeners.opened.size,
  }
}

function exactAlarmsWanted(wanted = true): ExactAlarmOffer & { [K in keyof ExactAlarmOffer]: jest.Mock } {
  return { wanted: jest.fn().mockResolvedValue(wanted), allow: jest.fn().mockResolvedValue(undefined), decline: jest.fn().mockResolvedValue(undefined) }
}

/** The board's `keep`, and what the app does with a push. */
function appStandIn() {
  return { keep: jest.fn(), arrived: jest.fn(), opened: jest.fn() } satisfies PushHandlers & { keep(): void }
}

/** The part with the session it is handed, Ada's kept on the phone, as the app puts them together. */
async function hook(given: Partial<RemindersDependencies> = {}, app = appStandIn()) {
  const deps: RemindersDependencies = { reminders: scheduler('undetermined'), baseUrl: BASE, ...given }
  const rendered = await renderHook(() => {
    const { session: part } = useSession({ ...dependencies({ sessions: memorySessions(session) }), baseUrl: BASE })
    const reminders = useReminders(part, app, deps)
    usePushListeners(part, deps.push, reminders.registerForPush, app)
    return { reminders, session: part }
  })
  return { current: () => rendered.result.current, unmount: rendered.unmount, deps, app }
}

const signOut = (current: () => { session: { signOut: ReturnType<typeof useSession>['session']['signOut'] } }) =>
  act(() => current().session.signOut({ endAtBackend: false, atOnce: () => undefined, then: async () => undefined }))

beforeEach(() => jest.spyOn(console, 'warn').mockImplementation(() => undefined))
afterEach(() => {
  jest.restoreAllMocks()
  jest.useRealTimers()
})

describe('the offer of the reminders (#273)', () => {
  it('is made once the board is loaded, while they may be asked for and it was not answered', async () => {
    const { current } = await hook()

    await act(() => current().reminders.loaded(session))

    expect(current().reminders.offerReminders).toBe(true)
  })

  it.each<[string, ReminderPermission, boolean]>([
    ['allowed already', 'granted', false],
    ['refused already', 'denied', false],
    ['answered with "Not now"', 'undetermined', true],
  ])('is not made when they are %s', async (_, permission, declined) => {
    const { current } = await hook({ reminders: scheduler(permission, { declined }) })

    await act(() => current().reminders.loaded(session))

    expect(current().reminders.offerReminders).toBe(false)
  })

  it('is not made when the phone cannot say', async () => {
    const reminders = { ...scheduler('undetermined'), permission: jest.fn().mockRejectedValue(new Error('no answer')) }
    const { current } = await hook({ reminders })

    await act(() => current().reminders.loaded(session))

    expect(current().reminders.offerReminders).toBe(false)
  })

  it('is not made on an answer that arrives after a sign-out (#428)', async () => {
    const permission = later<ReminderPermission>()
    const reminders = { ...scheduler('undetermined'), permission: jest.fn().mockReturnValue(permission.promise) }
    const { current } = await hook({ reminders })

    const loading = current().reminders.loaded(session)
    await signOut(current)
    permission.answer('undetermined')
    await act(() => loading)

    expect(current().reminders.offerReminders).toBe(false)
  })

  it('"Turn on": asks, schedules the board\'s reminders, and registers the phone for push (#277)', async () => {
    const { push } = pushing()
    const { current, app } = await hook({ push })
    await act(() => current().reminders.loaded(session))
    push.register.mockClear()

    await act(() => current().reminders.turnOnReminders())

    expect(current().reminders.offerReminders).toBe(false)
    expect(app.keep).toHaveBeenCalled()
    expect(push.register).toHaveBeenCalledWith(caller)
  })

  it('"Turn on", allowed only after a sign-out: nothing more for the session that ended (#428)', async () => {
    const { push } = pushing()
    const asked = later<boolean>()
    const reminders = { ...scheduler('undetermined'), ask: jest.fn().mockReturnValue(asked.promise) }
    const { current, app } = await hook({ reminders, push, exactAlarms: exactAlarmsWanted() })
    await act(() => current().reminders.loaded(session))
    push.register.mockClear()

    const turningOn = current().reminders.turnOnReminders()
    await signOut(current)
    asked.answer(true)
    await act(() => turningOn)

    expect(app.keep).not.toHaveBeenCalled()
    expect(current().reminders.offerExact).toBe(false)
    expect(push.register).not.toHaveBeenCalled()
  })

  it('"Turn on", refused by the platform: nothing is scheduled', async () => {
    const { current, app } = await hook({ reminders: scheduler('undetermined', { allows: false }) })
    await act(() => current().reminders.loaded(session))

    await act(() => current().reminders.turnOnReminders())

    expect(current().reminders.offerReminders).toBe(false)
    expect(app.keep).not.toHaveBeenCalled()
  })

  it('"Not now": the offer goes, and the answer is kept', async () => {
    const { current, deps } = await hook()
    await act(() => current().reminders.loaded(session))

    await act(async () => current().reminders.declineReminders())

    expect(current().reminders.offerReminders).toBe(false)
    expect(deps.reminders.decline).toHaveBeenCalled()
  })

  it('says so in the device log when "Not now" cannot be kept', async () => {
    const reminders = { ...scheduler('undetermined'), decline: jest.fn().mockRejectedValue(new Error('disk full')) }
    const { current } = await hook({ reminders })

    await act(async () => current().reminders.declineReminders())

    expect(console.warn).toHaveBeenCalledWith('The declined offer could not be kept', expect.any(Error))
  })
})

describe('the offer of exact alarms (#665)', () => {
  it('is made while the reminders are on and may come late', async () => {
    const { current } = await hook({ reminders: scheduler('granted'), exactAlarms: exactAlarmsWanted() })

    await act(() => current().reminders.loaded(session))

    expect(current().reminders.offerExact).toBe(true)
  })

  it('is made once the reminders are turned on', async () => {
    const { current } = await hook({ exactAlarms: exactAlarmsWanted() })
    await act(() => current().reminders.loaded(session))
    expect(current().reminders.offerExact).toBe(false)

    await act(() => current().reminders.turnOnReminders())

    expect(current().reminders.offerExact).toBe(true)
  })

  it('is not made where there are none to offer, or none wanted', async () => {
    const none = await hook({ reminders: scheduler('granted') })
    const unwanted = await hook({ reminders: scheduler('granted'), exactAlarms: exactAlarmsWanted(false) })

    await act(() => none.current().reminders.loaded(session))
    await act(() => unwanted.current().reminders.loaded(session))

    expect(none.current().reminders.offerExact).toBe(false)
    expect(unwanted.current().reminders.offerExact).toBe(false)
  })

  it('is not made on an answer that arrives after a sign-out (#428)', async () => {
    const wanted = later<boolean>()
    const exactAlarms = { ...exactAlarmsWanted(), wanted: jest.fn().mockReturnValue(wanted.promise) }
    const { current } = await hook({ reminders: scheduler('granted'), exactAlarms })

    const loading = current().reminders.loaded(session)
    await signOut(current)
    wanted.answer(true)
    await act(() => loading)

    expect(current().reminders.offerExact).toBe(false)
  })

  it('"Open settings": the offer goes, and a look begun before does not bring it back', async () => {
    const wanted = later<boolean>()
    const exactAlarms = { ...exactAlarmsWanted(), wanted: jest.fn().mockReturnValue(wanted.promise) }
    const { current } = await hook({ reminders: scheduler('granted'), exactAlarms })

    const looking = current().reminders.loaded(session)
    await act(async () => current().reminders.allowExactAlarms())
    wanted.answer(true)
    await act(() => looking)

    expect(current().reminders.offerExact).toBe(false)
    expect(exactAlarms.allow).toHaveBeenCalled()
  })

  it('"Not now": the offer goes, and the answer is kept', async () => {
    const exactAlarms = exactAlarmsWanted()
    const { current } = await hook({ reminders: scheduler('granted'), exactAlarms })
    await act(() => current().reminders.loaded(session))

    await act(async () => current().reminders.declineExactAlarms())
    await act(() => current().reminders.loaded(session))

    expect(current().reminders.offerExact).toBe(false)
    expect(exactAlarms.decline).toHaveBeenCalled()
  })

  it('says so in the device log when the setting cannot be opened', async () => {
    const exactAlarms = { ...exactAlarmsWanted(), allow: jest.fn().mockRejectedValue(new Error('no setting')) }
    const { current } = await hook({ reminders: scheduler('granted'), exactAlarms })

    await act(async () => current().reminders.allowExactAlarms())

    expect(console.warn).toHaveBeenCalledWith('The setting for exact alarms could not be opened', expect.any(Error))
  })
})

describe('a session that has ended', () => {
  it('leaves neither offer shown, when told', async () => {
    const { current } = await hook({ reminders: scheduler('granted'), exactAlarms: exactAlarmsWanted() })
    await act(() => current().reminders.loaded(session))

    await act(async () => current().reminders.forgetOffers())

    expect(current().reminders.offerReminders).toBe(false)
    expect(current().reminders.offerExact).toBe(false)
  })

  it('leaves no reminder scheduled for it', async () => {
    const { current, deps } = await hook({ reminders: scheduler('granted') })

    await act(() => current().reminders.clearReminders())

    expect(deps.reminders.replace).toHaveBeenCalledWith([])
  })

  it('is not held up by reminders that never answer (#699)', async () => {
    jest.useFakeTimers()
    const reminders = { ...scheduler('granted'), replace: jest.fn(() => new Promise<void>(() => undefined)) }
    const { current } = await hook({ reminders })
    let cleared = false

    const clearing = current().reminders.clearReminders().then(() => (cleared = true))
    await act(async () => jest.advanceTimersByTime(2999))
    expect(cleared).toBe(false)
    await act(async () => jest.advanceTimersByTime(1))
    await clearing

    expect(cleared).toBe(true)
  })

  it('says so in the device log when the reminders cannot be cleared', async () => {
    const reminders = { ...scheduler('granted'), replace: jest.fn().mockRejectedValue(new Error('denied')) }
    const { current } = await hook({ reminders })

    await act(() => current().reminders.clearReminders())

    expect(console.warn).toHaveBeenCalledWith('The reminders could not be cleared', expect.any(Error))
  })
})

describe('push (#277)', () => {
  it('registers the phone as the session loaded', async () => {
    const { push } = pushing()
    const { current } = await hook({ push })

    await act(() => current().reminders.loaded(session))

    expect(push.register).toHaveBeenCalledWith(caller)
  })

  it('registers a new token as it comes, as the session kept on the phone', async () => {
    const { push, newToken } = pushing()
    await hook({ push })
    const token: PushToken = { type: 'ios', data: 'new-token' }

    await newToken(token)

    expect(push.register).toHaveBeenCalledWith(caller, token)
  })

  it('tells the app of a push arrived and a push tapped', async () => {
    const { push, arrive, tap } = pushing()
    const { app } = await hook({ push })

    await arrive()
    expect(app.arrived).toHaveBeenCalledTimes(1)
    await tap()

    expect(app.opened).toHaveBeenCalledTimes(1)
  })

  it('stops listening once the app is gone', async () => {
    const pushed = pushing()
    const { unmount } = await hook({ push: pushed.push })
    expect(pushed.listening()).toBe(3)

    await act(async () => unmount())

    expect(pushed.listening()).toBe(0)
  })

  it('says so in the device log when the phone cannot be registered', async () => {
    const { push } = pushing()
    push.register.mockRejectedValue(new Error('offline'))
    const { current } = await hook({ push })

    await act(() => current().reminders.loaded(session))

    expect(console.warn).toHaveBeenCalledWith('This phone could not be registered for push', expect.any(Error))
  })
})
