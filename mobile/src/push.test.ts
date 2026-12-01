import { createPush, foregroundBehaviour, installationIdFrom, isPush, PUSH_CHANNEL, type PushApi, type PushToken } from './push'
import { waitFor } from '@testing-library/react-native'
import { memoryStore } from './testing'

const caller = { baseUrl: 'https://taskfest.example', token: 'taskfest_app_ada' }
const INSTALLATION = '3f2b8c1e-9a4d-4e7f-8b6a-2c5d1e0f9a7b'
const CHANNEL_NAME = 'Changed tasks'

/** A remote notification, as expo-notifications hands it over: its trigger is the push. */
const aPush = { request: { trigger: { type: 'push', payload: { taskId: '7' } } } }
/** A reminder the app scheduled itself. */
const aReminder = { request: { trigger: { type: 'date', value: 0 } } }

/** expo-notifications with notifications allowed, an APNs token, and listeners the test can call. */
function platform({ granted = true, token = { type: 'ios', data: 'a1b2c3' } as PushToken } = {}) {
  const listeners = {
    token: [] as ((token: PushToken) => void)[],
    received: [] as ((notification: unknown) => void)[],
    response: [] as ((response: { notification: unknown }) => void)[],
  }
  const subscribe = <T,>(list: T[]) => (listener: T) => {
    list.push(listener)
    return { remove: jest.fn(() => void list.splice(list.indexOf(listener), 1)) }
  }
  const api = {
    getPermissionsAsync: jest.fn().mockResolvedValue({ granted }),
    getDevicePushTokenAsync: jest.fn().mockResolvedValue(token),
    addPushTokenListener: jest.fn(subscribe(listeners.token)),
    addNotificationReceivedListener: jest.fn(subscribe(listeners.received)),
    addNotificationResponseReceivedListener: jest.fn(subscribe(listeners.response)),
    createChannel: jest.fn().mockResolvedValue(undefined),
  } satisfies PushApi
  return { api, listeners }
}

function pushWith(api: PushApi, send = jest.fn().mockResolvedValue(undefined), language: 'de' | 'en' = 'en') {
  return { push: createPush(api, async () => INSTALLATION, send, language, CHANNEL_NAME), send }
}

describe('registering the phone for push (#277)', () => {
  it('sends the native token, the platform and the app’s language under the installation’s id', async () => {
    const { api } = platform()
    const { push, send } = pushWith(api, undefined, 'de')

    await push.register(caller)

    expect(send).toHaveBeenCalledWith(caller, INSTALLATION, { platform: 'IOS', token: 'a1b2c3', language: 'de' })
  })

  it('sends Android’s FCM token as ANDROID, after making the pushes’ channel', async () => {
    const { api } = platform({ token: { type: 'android', data: 'fcm:token_1-x' } })
    const { push, send } = pushWith(api)

    await push.register(caller)

    expect(api.createChannel).toHaveBeenCalledWith(PUSH_CHANNEL, CHANNEL_NAME)
    expect(send).toHaveBeenCalledWith(caller, INSTALLATION, { platform: 'ANDROID', token: 'fcm:token_1-x', language: 'en' })
  })

  it('registers nothing, and asks for no token, while notifications are not allowed', async () => {
    const { api } = platform({ granted: false })
    const { push, send } = pushWith(api)

    await push.register(caller)

    expect(api.getDevicePushTokenAsync).not.toHaveBeenCalled()
    expect(send).not.toHaveBeenCalled()
  })

  it('registers once per session and token: a load of the board sends nothing new', async () => {
    const { api } = platform()
    const { push, send } = pushWith(api)

    await push.register(caller)
    await push.register(caller)

    expect(send).toHaveBeenCalledTimes(1)
  })

  it('registers again for a new app session, which the backend ties the device to', async () => {
    const { api } = platform()
    const { push, send } = pushWith(api)

    await push.register(caller)
    await push.register({ ...caller, token: 'taskfest_app_ada_again' })

    expect(send).toHaveBeenCalledTimes(2)
    expect(send).toHaveBeenLastCalledWith({ ...caller, token: 'taskfest_app_ada_again' }, INSTALLATION, expect.anything())
  })

  it('registers a token it is handed without asking the platform, which would hand it over again', async () => {
    const { api } = platform()
    const { push, send } = pushWith(api)

    await push.register(caller, { type: 'ios', data: 'd4e5f6' })

    expect(api.getDevicePushTokenAsync).not.toHaveBeenCalled()
    expect(send).toHaveBeenCalledWith(caller, INSTALLATION, { platform: 'IOS', token: 'd4e5f6', language: 'en' })
  })

  it('sends one registration while the same one is on its way', async () => {
    const { api } = platform()
    let answer: () => void = () => undefined
    const send = jest.fn(() => new Promise<void>((resolve) => (answer = resolve)))
    const { push } = pushWith(api, send)

    // The platform hands the token it was asked for to the token's listeners too.
    const both = Promise.all([push.register(caller), push.register(caller, { type: 'ios', data: 'a1b2c3' })])
    await waitFor(() => expect(send).toHaveBeenCalled())
    answer()
    await both

    expect(send).toHaveBeenCalledTimes(1)
  })

  it('tries again next time when a registration failed, and never throws', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    const { api } = platform()
    const send = jest.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(undefined)
    const { push } = pushWith(api, send)

    await expect(push.register(caller)).resolves.toBeUndefined()
    await push.register(caller)

    expect(send).toHaveBeenCalledTimes(2)
    expect(console.warn).toHaveBeenCalledWith('This phone could not be registered for push', expect.any(Error))
  })

  it('carries on when the platform has no token: a simulator without APNs, Android without Firebase', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    const { api } = platform()
    api.getDevicePushTokenAsync.mockRejectedValue(new Error('Default FirebaseApp is not initialized'))
    const { push, send } = pushWith(api)

    await expect(push.register(caller)).resolves.toBeUndefined()

    expect(send).not.toHaveBeenCalled()
    expect(console.warn).toHaveBeenCalledWith('This phone could not be registered for push', expect.any(Error))
  })

  it('registers no token of a kind the backend cannot send to', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    const { api } = platform({ token: { type: 'web', data: { endpoint: 'https://push.example' } } })
    const { push, send } = pushWith(api)

    await push.register(caller)

    expect(send).not.toHaveBeenCalled()
    expect(console.warn).toHaveBeenCalledWith('This phone could not be registered for push', expect.any(Error))
  })

  it('passes on a new token from the platform, until let go', () => {
    const { api, listeners } = platform()
    const { push } = pushWith(api)
    const onToken = jest.fn()

    const stop = push.onTokenChange(onToken)
    listeners.token.forEach((listener) => listener({ type: 'android', data: 'new' }))
    stop()

    expect(onToken).toHaveBeenCalledWith({ type: 'android', data: 'new' })
    expect(listeners.token).toHaveLength(0)
  })
})

describe('a push arriving or tapped (#277)', () => {
  it('is told from a reminder by its trigger', () => {
    expect(isPush(aPush)).toBe(true)
    expect(isPush(aReminder)).toBe(false)
    expect(isPush({ request: { trigger: null } })).toBe(false)
  })

  it('shows nothing while the app is in the foreground, where the board reloads instead', () => {
    expect(foregroundBehaviour(aPush)).toEqual({
      shouldPlaySound: false,
      shouldSetBadge: false,
      shouldShowBanner: false,
      shouldShowList: false,
    })
  })

  it('leaves a reminder shown as it would be outside the app', () => {
    expect(foregroundBehaviour(aReminder)).toEqual({
      shouldPlaySound: true,
      shouldSetBadge: false,
      shouldShowBanner: true,
      shouldShowList: true,
    })
  })

  it('says when a push arrives in the foreground, and not for a reminder', () => {
    const { api, listeners } = platform()
    const { push } = pushWith(api)
    const onArrival = jest.fn()

    const stop = push.onArrival(onArrival)
    listeners.received.forEach((listener) => listener(aReminder))
    expect(onArrival).not.toHaveBeenCalled()
    listeners.received.forEach((listener) => listener(aPush))
    stop()

    expect(onArrival).toHaveBeenCalledTimes(1)
    expect(listeners.received).toHaveLength(0)
  })

  it('says when a push is tapped, and not for a reminder', () => {
    const { api, listeners } = platform()
    const { push } = pushWith(api)
    const onOpened = jest.fn()

    const stop = push.onOpened(onOpened)
    listeners.response.forEach((listener) => listener({ notification: aReminder }))
    expect(onOpened).not.toHaveBeenCalled()
    listeners.response.forEach((listener) => listener({ notification: aPush }))
    stop()

    expect(onOpened).toHaveBeenCalledTimes(1)
    expect(listeners.response).toHaveLength(0)
  })
})

describe('the installation’s id (#277)', () => {
  it('is made once, in lower case, and kept', async () => {
    const store = memoryStore()
    const newId = jest.fn(() => INSTALLATION.toUpperCase())

    await expect(installationIdFrom(store, newId)()).resolves.toBe(INSTALLATION)
    await expect(installationIdFrom(store, newId)()).resolves.toBe(INSTALLATION)

    expect(newId).toHaveBeenCalledTimes(1)
    expect(store.values.get('taskfest.installationId')).toBe(INSTALLATION)
  })

  it('is read once per run', async () => {
    const store = memoryStore()
    const getItemAsync = jest.spyOn(store, 'getItemAsync')
    const id = installationIdFrom(store, () => INSTALLATION)

    await Promise.all([id(), id()])

    expect(getItemAsync).toHaveBeenCalledTimes(1)
  })

  it('is made anew when what is kept is no id', async () => {
    const store = memoryStore()
    store.values.set('taskfest.installationId', 'garbage')

    await expect(installationIdFrom(store, () => INSTALLATION)()).resolves.toBe(INSTALLATION)
  })

  it('is looked for again next time when the keychain could not be read', async () => {
    const store = memoryStore()
    jest.spyOn(store, 'getItemAsync').mockRejectedValueOnce(new Error('locked'))
    const id = installationIdFrom(store, () => INSTALLATION)

    await expect(id()).rejects.toThrow('locked')
    await expect(id()).resolves.toBe(INSTALLATION)
  })
})

describe('what registering asks of the platform (#277)', () => {
  it('makes Android’s channel once per run', async () => {
    const { api } = platform()
    const { push } = pushWith(api)

    await push.register(caller)
    await push.register({ ...caller, token: 'taskfest_app_ada_again' })

    expect(api.createChannel).toHaveBeenCalledTimes(1)
  })

  it('makes it again next time when the platform would not', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    const { api } = platform()
    api.createChannel.mockRejectedValueOnce(new Error('no'))
    const { push, send } = pushWith(api)

    await push.register(caller)
    await push.register(caller)

    expect(api.createChannel).toHaveBeenCalledTimes(2)
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('asks for the token once per run, and registers a new session with the one it has', async () => {
    const { api } = platform()
    const { push, send } = pushWith(api)

    await push.register(caller)
    await push.register(caller)
    await push.register({ ...caller, token: 'taskfest_app_ada_again' })

    expect(api.getDevicePushTokenAsync).toHaveBeenCalledTimes(1)
    expect(send).toHaveBeenCalledTimes(2)
    expect(send).toHaveBeenLastCalledWith({ ...caller, token: 'taskfest_app_ada_again' }, INSTALLATION, expect.anything())
  })

  it('asks nothing more when the platform hands over the token it was just asked for', async () => {
    const { api, listeners } = platform()
    const { push, send } = pushWith(api)
    const onToken = jest.fn((token: PushToken) => void push.register(caller, token))
    push.onTokenChange(onToken)

    await push.register(caller)
    // iOS and Android hand the token they were asked for to the token's listeners as well.
    listeners.token.forEach((listener) => listener({ type: 'ios', data: 'a1b2c3' }))
    await Promise.resolve()

    expect(onToken).not.toHaveBeenCalled()
    expect(api.getPermissionsAsync).toHaveBeenCalledTimes(1)
    expect(api.createChannel).toHaveBeenCalledTimes(1)
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('passes on no token the platform hands over while it is being asked for that one', async () => {
    const { api, listeners } = platform()
    let hand: (token: PushToken) => void = () => undefined
    api.getDevicePushTokenAsync.mockImplementation(() => new Promise((resolve) => (hand = resolve)))
    const { push, send } = pushWith(api)
    const onToken = jest.fn()
    push.onTokenChange(onToken)

    const registering = push.register(caller)
    await waitFor(() => expect(api.getDevicePushTokenAsync).toHaveBeenCalled())
    // The listener may hear of it before the answer arrives.
    listeners.token.forEach((listener) => listener({ type: 'ios', data: 'a1b2c3' }))
    hand({ type: 'ios', data: 'a1b2c3' })
    await registering

    expect(onToken).not.toHaveBeenCalled()
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('registers a new token from the listener, and uses it from then on', async () => {
    const { api, listeners } = platform()
    const { push, send } = pushWith(api)
    push.onTokenChange((token) => void push.register(caller, token))

    await push.register(caller)
    listeners.token.forEach((listener) => listener({ type: 'ios', data: 'rolled' }))
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2))
    await push.register({ ...caller, token: 'taskfest_app_ada_again' })

    expect(send).toHaveBeenLastCalledWith({ ...caller, token: 'taskfest_app_ada_again' }, INSTALLATION, {
      platform: 'IOS',
      token: 'rolled',
      language: 'en',
    })
    expect(api.getDevicePushTokenAsync).toHaveBeenCalledTimes(1)
  })
})

describe('the token, in a development build (#277)', () => {
  afterEach(() => jest.restoreAllMocks())

  it('is logged once, as the platform first hands it over, for a tester to send a push to', async () => {
    jest.spyOn(console, 'info').mockImplementation(() => undefined)
    const { api } = platform()
    const push = createPush(api, async () => INSTALLATION, jest.fn().mockResolvedValue(undefined), 'en', CHANNEL_NAME, true)

    await push.register(caller)
    await push.register({ ...caller, token: 'taskfest_app_ada_again' })

    expect(console.info).toHaveBeenCalledTimes(1)
    expect(console.info).toHaveBeenCalledWith('Push token (development build only):', 'a1b2c3')
  })

  it('is never logged otherwise', async () => {
    jest.spyOn(console, 'info').mockImplementation(() => undefined)
    const { api } = platform()
    const { push } = pushWith(api)

    await push.register(caller)

    expect(console.info).not.toHaveBeenCalled()
  })
})

describe('a token handed over while signed out (#277)', () => {
  it('is the one sent once signed in again in the same run', async () => {
    const { api, listeners } = platform()
    const { push, send } = pushWith(api)
    let signedIn = true
    push.onTokenChange((token) => signedIn && void push.register(caller, token))

    await push.register(caller)
    signedIn = false
    listeners.token.forEach((listener) => listener({ type: 'ios', data: 'rolled' }))
    signedIn = true
    await push.register({ ...caller, token: 'taskfest_app_ada_again' })

    expect(send).toHaveBeenLastCalledWith({ ...caller, token: 'taskfest_app_ada_again' }, INSTALLATION, {
      platform: 'IOS',
      token: 'rolled',
      language: 'en',
    })
    expect(api.getDevicePushTokenAsync).toHaveBeenCalledTimes(1)
  })
})
