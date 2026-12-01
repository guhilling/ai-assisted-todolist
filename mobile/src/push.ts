/**
 * Push notifications (#277), the app's side: registering this phone with the backend, which sends
 * to APNs and FCM itself when a task changes on another of the user's devices, and what a push does
 * when it arrives or is tapped. Only on the variants that have push (`variants.ts`); the dev build
 * has none. `doc/mobile/push.md` says how it works as a whole.
 *
 * Imported by `app.config.ts` for the channel's id, so it imports nothing but types.
 */
import type { Caller } from './api'
import type { KeyValueStore } from './staySignedIn'
import type { DeviceRegistration, Language } from './web'

/**
 * Android's channel for pushes: what its settings list them as, apart from the reminders'. The
 * build names it Firebase's default channel (`app.config.ts`), so a push shown while the app is not
 * running lands in it, though the backend's message names no channel.
 */
export const PUSH_CHANNEL = 'changes'

/** A push token as expo-notifications hands it over: APNs' in hex on iOS, FCM's on Android. */
export type PushToken = { type: string; data: unknown }

/** A notification, as far as the app looks at it: what triggered it -- for a push, `type: 'push'`. */
export type Notice = { request: { trigger: unknown } }

/** A listener's subscription, as expo-notifications hands it back. */
export type Subscription = { remove(): void }

/**
 * What push needs of the platform: expo-notifications' calls, narrowed to push's use and adapted to
 * it in `Main.tsx`, where the compiler checks them against the library -- as `NotificationsApi` is
 * for the reminders -- and tests stand in for it here.
 */
export type PushApi = {
  getPermissionsAsync(): Promise<{ granted: boolean }>
  /** The native token; on iOS this registers with APNs, on Android it needs Firebase's file. */
  getDevicePushTokenAsync(): Promise<PushToken>
  /** Called with each new token -- also the one `getDevicePushTokenAsync` has just handed over. */
  addPushTokenListener(listener: (token: PushToken) => void): Subscription
  /** A notification arriving while the app is in the foreground. */
  addNotificationReceivedListener(listener: (notification: Notice) => void): Subscription
  /** A notification tapped. */
  addNotificationResponseReceivedListener(listener: (response: { notification: Notice }) => void): Subscription
  /** Android's channel; nothing on iOS. */
  createChannel(id: string, name: string): Promise<void>
}

/** Who the registration is sent as, and what it is sent with. */
export type SendRegistration = (caller: Caller, installationId: string, registration: DeviceRegistration) => Promise<void>

/** Push as the app uses it (#277): registering, and hearing of a push that arrived or was tapped. */
export type Push = {
  /**
   * Registers this phone for the session's pushes, if notifications are allowed: with the token
   * handed in, or the one known -- asked of the platform once per run. Sent once per session and
   * token, and never throws: a phone that cannot be registered gets no pushes, and the app works on.
   */
  register(caller: Caller, token?: PushToken): Promise<void>
  /**
   * Calls back with every new token, until the function handed back is called: not with the one the
   * platform hands over again when asked for it.
   */
  onTokenChange(listener: (token: PushToken) => void): () => void
  /** Calls back when a push arrives while the app is in the foreground, until let go. */
  onArrival(listener: () => void): () => void
  /** Calls back when a push is tapped, until let go. */
  onOpened(listener: () => void): () => void
}

/** The push services the backend sends to, by the platform expo-notifications names a token by. */
const PLATFORMS: Record<string, DeviceRegistration['platform']> = { ios: 'IOS', android: 'ANDROID' }

/**
 * Push with expo-notifications (#277).
 *
 * @param installationId this installation's id, as `installationIdFrom` keeps it
 * @param send the registration's request (`registerDevice` in `api.ts`)
 * @param language the app's own, which the backend writes the pushes in
 * @param channelName the Android channel's name, in the app's language
 * @param logToken whether to log the token once, as it is first known: a development build's
 *   (`__DEV__`), for a tester to send a push to (doc/mobile/push.md); never a release build's
 */
export function createPush(
  api: PushApi,
  installationId: () => Promise<string>,
  send: SendRegistration,
  language: Language,
  channelName: string,
  logToken = false,
): Push {
  /** What was last registered, or is being: the session's token and the push token. */
  let registered: string | null = null
  /** The token last known: asked for once per run, then the listener's -- a new one replaces it. */
  let latest: PushToken | null = null
  /** The platform being asked for the token: it hands the same one to the listener meanwhile. */
  let asking: Promise<unknown> | null = null
  /** Whether Android's channel was made in this run: once is enough. */
  let channelMade = false

  const keyOf = (caller: Caller, token: PushToken) => `${caller.token} ${String(token.data)}`

  /** Takes a token as the one known, whoever handed it over, signed in or not. */
  const know = (token: PushToken) => {
    if (logToken && !latest) {
      console.info('Push token (development build only):', token.data)
    }
    latest = token
  }

  const tokenNow = async () => {
    if (!latest) {
      const answer = api.getDevicePushTokenAsync()
      asking = answer.catch(() => undefined)
      try {
        know(await answer)
      } finally {
        asking = null
      }
    }
    return latest as PushToken
  }

  const registerNow = async (caller: Caller, handed?: PushToken) => {
    if (handed) {
      know(handed)
      // Registered already: nothing to ask the platform.
      if (registered === keyOf(caller, handed)) {
        return
      }
    }
    if (!(await api.getPermissionsAsync()).granted) {
      return
    }
    // Android shows a push only on a channel that exists, and asks nothing before one does.
    if (!channelMade) {
      await api.createChannel(PUSH_CHANNEL, channelName)
      channelMade = true
    }
    const token = handed ?? (await tokenNow())
    const platform = PLATFORMS[token.type]
    if (!platform || typeof token.data !== 'string') {
      throw new Error(`A ${token.type} push token is none the backend sends to.`)
    }
    const key = keyOf(caller, token)
    if (registered === key) {
      return
    }
    registered = key
    try {
      await send(caller, await installationId(), { platform, token: token.data, language })
    } catch (failure) {
      if (registered === key) {
        registered = null
      }
      throw failure
    }
  }

  return {
    async register(caller, token) {
      try {
        await registerNow(caller, token)
      } catch (failure) {
        console.warn('This phone could not be registered for push', failure)
      }
    },

    // Only a token that is new: the platform hands the one it was just asked for to the listener
    // too, on iOS and Android alike, and that one is being registered already.
    onTokenChange(listener) {
      // Known at once, so a sign-in later in the run registers it, though none was signed in to
      // register it now.
      const passOn = (token: PushToken) => {
        if (token.data !== latest?.data) {
          know(token)
          listener(token)
        }
      }
      const subscription = api.addPushTokenListener((token) => {
        if (asking) {
          void asking.then(() => passOn(token))
        } else {
          passOn(token)
        }
      })
      return () => subscription.remove()
    },

    onArrival(listener) {
      const subscription = api.addNotificationReceivedListener((notification) => isPush(notification) && listener())
      return () => subscription.remove()
    },

    onOpened(listener) {
      const subscription = api.addNotificationResponseReceivedListener(({ notification }) => isPush(notification) && listener())
      return () => subscription.remove()
    },
  }
}

/** Whether a notification is a push from the backend, rather than a reminder the app scheduled. */
export function isPush(notification: Notice): boolean {
  const trigger = notification.request.trigger
  return typeof trigger === 'object' && trigger !== null && (trigger as { type?: unknown }).type === 'push'
}

/**
 * How a notification arriving while the app is in the foreground is shown: a reminder as it would be
 * outside the app; a push not at all, since the board it is about reloads instead (#277).
 */
export function foregroundBehaviour(notification: Notice) {
  const shown = !isPush(notification)
  return { shouldPlaySound: shown, shouldSetBadge: false, shouldShowBanner: shown, shouldShowList: shown }
}

/** Where the installation's id is kept in the keychain. */
const INSTALLATION_ID = 'taskfest.installationId'

/** An installation id as the contract takes it: a UUID in lower case, with its hyphens. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

/**
 * This installation's id (#277), which the backend knows the phone by: made once, and kept in the
 * keychain beside the app session. It is no secret; the keychain is where the app keeps what must
 * outlast a cleared cache, and on iOS it also outlasts a reinstall, as the app session there does,
 * so a reinstalled app registers as the same phone rather than as a second one for one session.
 * Read once per run; a keychain that cannot be read is tried again the next time.
 *
 * @param randomUUID makes a new one (expo-crypto's)
 */
export function installationIdFrom(store: KeyValueStore, randomUUID: () => string): () => Promise<string> {
  let id: Promise<string> | null = null
  const read = async () => {
    const kept = await store.getItemAsync(INSTALLATION_ID)
    if (kept && UUID.test(kept)) {
      return kept
    }
    const made = randomUUID().toLowerCase()
    await store.setItemAsync(INSTALLATION_ID, made)
    return made
  }
  return () => {
    id ??= read().catch((failure: unknown) => {
      id = null
      throw failure
    })
    return id
  }
}
