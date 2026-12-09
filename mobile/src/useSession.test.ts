import { act, renderHook } from '@testing-library/react-native'
import { RequestFailedError, SignedOutError } from './api'
import type { Session } from './session'
import { BASE, dependencies, idToken, later, memorySessions, NOW, session } from './testing'
import { useSession, type SessionDependencies } from './useSession'

/**
 * The session part of the app (#735): which session is signed in, signing in and out, and the
 * check every other part makes before acting on a late answer.
 */

/** The app's shared stand-ins, with a provider that signs Ada in, and the backend at BASE. */
function deps(overrides: Partial<SessionDependencies> = {}): SessionDependencies {
  return { ...dependencies({ provider: { signIn: jest.fn().mockResolvedValue({ idToken }) } }), baseUrl: BASE, ...overrides }
}

/** The session part, as the app is handed it. */
async function hook(given: SessionDependencies) {
  const rendered = await renderHook(() => useSession(given))
  return () => rendered.result.current.session
}

/** A sign-out with none of the app's own steps. */
const quietly = { endAtBackend: true, atOnce: () => undefined, then: async () => undefined }

// A failed sign-in and the like say so in the device log, which a test need not show.
beforeEach(() => jest.spyOn(console, 'warn').mockImplementation(() => undefined))
afterEach(() => jest.restoreAllMocks())

describe('the session (#735)', () => {

  it('is the one kept on the phone, while it is still good', async () => {
    const part = await hook(deps())

    await expect(part().sessionNow()).resolves.toEqual(session)
  })

  it('is none once it has run out, and is forgotten then', async () => {
    const sessions = memorySessions({ ...session, expiresAt: NOW - 1 })
    const part = await hook(deps({ sessions }))

    await expect(part().sessionNow()).resolves.toBeNull()
    expect(sessions.current()).toBeNull()
  })

  it('reads the phone once for lookups that overlap', async () => {
    const sessions = memorySessions(session)
    const load = jest.spyOn(sessions, 'load')
    const part = await hook(deps({ sessions }))

    await Promise.all([part().sessionNow(), part().sessionNow()])

    expect(load).toHaveBeenCalledTimes(1)
  })

  it('makes the caller requests are sent as', async () => {
    const part = await hook(deps())

    await expect(part().caller()).resolves.toEqual({ baseUrl: BASE, token: session.token })
  })

  it('refuses a caller when nobody is signed in', async () => {
    const part = await hook(deps({ sessions: memorySessions(null) }))

    await expect(part().caller()).rejects.toBeInstanceOf(SignedOutError)
  })
})

describe('the check that a sign-in has not ended (#428)', () => {
  it('holds until the next sign-out', async () => {
    const part = await hook(deps())
    const signedOut = part().sinceSignIn()
    expect(signedOut()).toBe(false)

    await act(() => part().signOut(quietly))

    expect(signedOut()).toBe(true)
  })

  it('has ended already for whatever begins during a sign-out', async () => {
    const part = await hook(deps())
    let during: (() => boolean) | undefined

    await act(() => part().signOut({ ...quietly, atOnce: () => (during = part().sinceSignIn()) }))

    expect(during!()).toBe(true)
  })
})

describe('signing out', () => {
  it('runs what goes at once before the session is forgotten, and the rest after', async () => {
    const sessions = memorySessions(session)
    const seen: (Session | null)[] = []
    const part = await hook(deps({ sessions }))

    await act(() =>
      part().signOut({
        endAtBackend: true,
        atOnce: () => void seen.push(sessions.current()),
        then: async () => void seen.push(sessions.current()),
      }),
    )

    expect(seen).toEqual([session, null])
  })

  it('ends the app session at the backend too', async () => {
    const given = deps()
    const part = await hook(given)

    await act(() => part().signOut(quietly))

    expect(given.appSessions.end).toHaveBeenCalledWith(session.token)
  })

  it('leaves the backend alone when the session ended there', async () => {
    const given = deps()
    const part = await hook(given)

    await act(() => part().signOut({ ...quietly, endAtBackend: false }))

    expect(given.appSessions.end).not.toHaveBeenCalled()
  })

  it('signs out of Google too for a session from Google', async () => {
    const google = { signIn: jest.fn(), signOut: jest.fn().mockResolvedValue(undefined) }
    const part = await hook(deps({ sessions: memorySessions({ ...session, via: 'google' }), google }))

    await act(() => part().signOut(quietly))

    expect(google.signOut).toHaveBeenCalled()
  })

  it('hands out no session while it forgets the one kept', async () => {
    const sessions = memorySessions(session)
    const clearing = later<void>()
    jest.spyOn(sessions, 'clear').mockReturnValue(clearing.promise)
    const part = await hook(deps({ sessions }))

    const signingOut = part().signOut(quietly)
    const asked = part().sessionNow()
    clearing.answer()
    await act(() => signingOut)

    await expect(asked).resolves.toBeNull()
  })
})

describe('signing in', () => {
  it('trades the provider’s ID token for an app session, keeps it, and hands it on', async () => {
    const sessions = memorySessions(null)
    const signedIn = jest.fn().mockResolvedValue(undefined)
    const given = deps({ sessions })
    const part = await hook(given)

    await act(() => part().signIn(undefined, { signedIn, failed: jest.fn() }))

    // The shared backend's session has the ID token's own value for its token.
    const ada = { token: idToken, expiresAt: Date.UTC(2100, 0, 1), email: 'ada@example.com' }
    expect(given.appSessions.start).toHaveBeenCalledWith(idToken)
    expect(sessions.current()).toEqual(ada)
    expect(signedIn).toHaveBeenCalledWith(ada)
  })

  it('notes a session from Google as Google’s', async () => {
    const sessions = memorySessions(null)
    const google = { signIn: jest.fn().mockResolvedValue({ idToken }), signOut: jest.fn() }
    const part = await hook(deps({ sessions, google }))

    await act(() => part().signIn('google', { signedIn: jest.fn(), failed: jest.fn() }))

    expect(sessions.current()).toMatchObject({ via: 'google' })
  })

  it('does nothing when the provider was turned away from', async () => {
    const signedIn = jest.fn()
    const failed = jest.fn()
    const part = await hook(deps({ provider: { signIn: jest.fn().mockResolvedValue(null) } }))

    await act(() => part().signIn(undefined, { signedIn, failed }))

    expect(signedIn).not.toHaveBeenCalled()
    expect(failed).not.toHaveBeenCalled()
  })

  it('starts one sign-in at a time', async () => {
    const asked = later<{ idToken: string }>()
    const provider = { signIn: jest.fn().mockReturnValue(asked.promise) }
    const part = await hook(deps({ provider }))

    const first = part().signIn(undefined, { signedIn: jest.fn(), failed: jest.fn() })
    expect(part().isSigningIn()).toBe(true)
    await part().signIn(undefined, { signedIn: jest.fn(), failed: jest.fn() })
    asked.answer({ idToken })
    await act(() => first)

    expect(provider.signIn).toHaveBeenCalledTimes(1)
    expect(part().isSigningIn()).toBe(false)
  })

  it('says it failed when the backend will not trade, and signs out of Google', async () => {
    const failed = jest.fn()
    const google = { signIn: jest.fn().mockResolvedValue({ idToken }), signOut: jest.fn().mockResolvedValue(undefined) }
    const appSessions = { start: jest.fn().mockRejectedValue(new SignedOutError()), end: jest.fn() }
    const part = await hook(deps({ google, appSessions }))

    await act(() => part().signIn('google', { signedIn: jest.fn(), failed }))

    expect(failed).toHaveBeenCalled()
    expect(google.signOut).toHaveBeenCalled()
  })

  it('waits for what has to be done first', async () => {
    const first = later<void>()
    const signedIn = jest.fn().mockResolvedValue(undefined)
    const part = await hook(deps({ sessions: memorySessions(null) }))

    const signingIn = part().signIn(undefined, { first: () => first.promise, signedIn, failed: jest.fn() })
    await act(async () => undefined)
    expect(signedIn).not.toHaveBeenCalled()
    first.answer()
    await act(() => signingIn)

    expect(signedIn).toHaveBeenCalled()
  })

  it('stands in for a lookup while the session is being kept, so none reads the keychain meanwhile', async () => {
    const sessions = memorySessions(null)
    const saving = later<void>()
    jest.spyOn(sessions, 'save').mockReturnValue(saving.promise)
    const part = await hook(deps({ sessions }))

    const signingIn = part().signIn(undefined, { signedIn: jest.fn().mockResolvedValue(undefined), failed: jest.fn() })
    await act(async () => undefined)
    const asked = part().sessionNow()
    saving.answer()
    await act(() => signingIn)

    await expect(asked).resolves.toMatchObject({ token: idToken })
  })
})

describe('Sign in with Apple (#281)', () => {
  it('is offered once the phone says it can', async () => {
    const apple = { available: jest.fn().mockResolvedValue(true), signIn: jest.fn(), confirm: jest.fn() }
    const rendered = await renderHook(() => useSession(deps({ apple })))

    await act(async () => undefined)

    expect(rendered.result.current.appleAvailable).toBe(true)
  })

  it('is not offered without Apple', async () => {
    const rendered = await renderHook(() => useSession(deps()))

    expect(rendered.result.current.appleAvailable).toBe(false)
  })
})

describe('what every other part is handed', () => {
  it('stays the same when Apple’s availability arrives, so nothing that depends on it starts again', async () => {
    const available = later<boolean>()
    const given = deps({ apple: { available: jest.fn(() => available.promise), signIn: jest.fn(), confirm: jest.fn() } })
    const rendered = await renderHook(() => useSession(given))
    const before = rendered.result.current.session
    expect(rendered.result.current.appleAvailable).toBe(false)

    await act(async () => available.answer(true))

    expect(rendered.result.current.appleAvailable).toBe(true)
    expect(rendered.result.current.session).toBe(before)
  })
})

describe('deleting the account (#275)', () => {
  const caller = { baseUrl: BASE, token: session.token }
  const confirming = new RequestFailedError(428)

  it('asks the backend to delete it', async () => {
    const given = deps()
    const part = await hook(given)

    await expect(part().removeAccount(caller)).resolves.toBe('deleted')
    expect(given.deleteAccount).toHaveBeenCalledWith(caller)
  })

  it('has Apple confirm it when the backend asks, and sends Apple’s code (#635)', async () => {
    const deleteAccount = jest.fn().mockRejectedValueOnce(confirming).mockResolvedValue(undefined)
    const apple = { available: jest.fn().mockResolvedValue(true), signIn: jest.fn(), confirm: jest.fn().mockResolvedValue('code-1') }
    const part = await hook(deps({ deleteAccount, apple }))

    await expect(part().removeAccount(caller)).resolves.toBe('deleted')
    expect(deleteAccount).toHaveBeenLastCalledWith(caller, 'code-1')
  })

  it('deletes nothing when Apple’s sheet is turned away', async () => {
    const deleteAccount = jest.fn().mockRejectedValueOnce(confirming)
    const apple = { available: jest.fn().mockResolvedValue(true), signIn: jest.fn(), confirm: jest.fn().mockResolvedValue(null) }
    const part = await hook(deps({ deleteAccount, apple }))

    await expect(part().removeAccount(caller)).resolves.toBe('turnedAway')
    expect(deleteAccount).toHaveBeenCalledTimes(1)
  })

  it('hands on any other refusal', async () => {
    const part = await hook(deps({ deleteAccount: jest.fn().mockRejectedValue(new RequestFailedError(500)) }))

    await expect(part().removeAccount(caller)).rejects.toBeInstanceOf(RequestFailedError)
  })
})
