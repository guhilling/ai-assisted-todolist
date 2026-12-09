import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { RequestFailedError, SignedOutError, type Caller } from './api'
import type { AppleProvider } from './apple'
import type { GoogleProvider } from './google'
import type { Session } from './session'
import { appSessionFrom, currentSession, type SessionStore, type Tokens, type Trade } from './staySignedIn'

/** What the session needs from outside the app: the app's own dependencies of these names. */
export type SessionDependencies = {
  sessions: SessionStore
  provider: { signIn(): Promise<Tokens | null> }
  google?: Pick<GoogleProvider, 'signIn' | 'signOut'>
  apple?: AppleProvider
  appSessions: { start: Trade; end(token: string): Promise<void> }
  deleteAccount(caller: Caller, appleAuthorizationCode?: string): Promise<void>
  now(): number
  /** Where the backend is: the variant's. */
  baseUrl: string
}

/** The steps of a sign-in that are the app's, around the session's own. */
export type SignInSteps = {
  /** What has to be done before the session is kept: the start forgetting a board, say (#634). */
  first?: () => Promise<unknown> | null | undefined
  /** Shows the board of the session just signed in. */
  signedIn(session: Session): Promise<void>
  /** Says the sign-in did not work. */
  failed(): void
}

/** The steps of a sign-out that are the app's, around forgetting the session. */
export type SignOutSteps = {
  /**
   * Whether the app session is ended at the backend too (#281): not when the backend has ended it
   * already -- refused, or gone with the account.
   */
  endAtBackend: boolean
  /** What goes before anything is awaited, so no answer arriving meanwhile finds it still there. */
  atOnce(): void
  /** What goes once the session is forgotten: everything kept and shown for it. */
  then(): Promise<void>
}

/**
 * The session (#735): which one is signed in, signing in and out, and deleting the account --
 * handed to every other part of the app, which asks it before acting on an answer that may have
 * arrived after a sign-out (#428).
 *
 * The phone's keychain is read once for lookups that overlap, and stood in for while it changes:
 * while a sign-out forgets the session, a lookup finds none; while a sign-in keeps one, a lookup
 * finds that one -- never a keychain half written.
 */
export function useSession({ sessions, provider, google, apple, appSessions, deleteAccount, now, baseUrl }: SessionDependencies) {
  /** Raised by every sign-out, so a start or a load begun before one does not sign back in after it. */
  const signOuts = useRef(0)
  /** The sign-outs under way: whatever begins during one belongs to the session it ends. */
  const signingOut = useRef(0)
  /** A sign-in under way: a second one is not started meanwhile, nor does the app start over. */
  const signingIn = useRef(false)
  /**
   * The lookup of the kept session under way, shared -- or what stands in for one: while the app
   * signs out, the sign-out's own forgetting of the session, which hands out none; while it signs
   * in, the session being saved.
   */
  const lookup = useRef<Promise<Session | null> | null>(null)
  /** Whether this phone can sign in with Apple (#281), asked once: Apple's button shows only then. */
  const [appleAvailable, setAppleAvailable] = useState(false)
  useEffect(() => {
    let current = true
    void apple?.available().then((available) => current && setAppleAvailable(available))
    return () => {
      current = false
    }
  }, [apple])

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

  /** The session signed in, or null: one kept on the phone and still good. */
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

  /** The session to send a request as; a `SignedOutError` when nobody is signed in. */
  const caller = useCallback(async (): Promise<Caller> => {
    const session = await sessionNow()
    if (!session) {
      throw new SignedOutError()
    }
    return { baseUrl, token: session.token }
  }, [baseUrl, sessionNow])

  /** Has Google's SDK forget the account too, so the next sign-in asks which one. Never waited for. */
  const signOutOfGoogle = useCallback(() => {
    google?.signOut().catch((failure: unknown) => {
      console.warn('Google could not be signed out of', failure)
    })
  }, [google])

  /**
   * Signs out: counted first, so that whatever began before finds its sign-in ended; then the app's
   * own steps that go at once, the session forgotten -- on the phone, at Google, and at the backend
   * -- and the app's steps that follow.
   */
  const signOut = useCallback(
    async (steps: SignOutSteps) => {
      signOuts.current += 1
      signingOut.current += 1
      try {
        steps.atOnce()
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
        // The app session ends at the backend too (#281), unless the backend has ended it already.
        // Not waited for either: offline, the phone forgets it all the same, and the backend ends
        // it at the latest when its thirty days are over.
        if (kept && steps.endAtBackend) {
          appSessions.end(kept.token).catch((failure: unknown) => {
            console.warn('The app session could not be ended at the backend', failure)
          })
        }
        await steps.then()
      } finally {
        signingOut.current -= 1
      }
    },
    [appSessions, sessions, signOutOfGoogle],
  )

  /**
   * Signs in with the variant's provider, with Google or with Apple: a Google session says so, to
   * be signed out of Google too. The ID token is traded for an app session at once (#281). Refused,
   * unanswered or not possible just now, the sign-in did not work; the next one brings a new token
   * to trade.
   */
  const signIn = useCallback(
    async (via: 'google' | 'apple' | undefined, steps: SignInSteps) => {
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
        await steps.first?.()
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
        await steps.signedIn(await signingInNow)
      } catch (failure) {
        // Logged for the device log -- the only trace a failed sign-in on a test device leaves.
        console.warn('Signing in failed', failure)
        // Google's SDK may be signed in though the app is not: forgotten, as signing out does.
        if (via === 'google') {
          signOutOfGoogle()
        }
        steps.failed()
      } finally {
        signingIn.current = false
      }
    },
    [apple, appSessions, google, provider, sessions, signOutOfGoogle],
  )

  /** Whether a sign-in is under way: coming back from its browser is no reason to start over. */
  const isSigningIn = useCallback(() => signingIn.current, [])

  /**
   * Deletes the account as this caller; `turnedAway` when the person turned Apple's confirmation
   * away and nothing was deleted. An account signed in with Apple goes only once Apple confirms it (#635):
   * the backend says so, and Apple's sheet comes up once more.
   */
  const removeAccount = useCallback(
    async (asWhom: Caller): Promise<'deleted' | 'turnedAway'> => {
      try {
        await deleteAccount(asWhom)
        return 'deleted'
      } catch (failure) {
        if (!(failure instanceof RequestFailedError && failure.status === 428) || !apple) {
          throw failure
        }
        const code = await apple.confirm()
        if (code === null) {
          return 'turnedAway'
        }
        await deleteAccount(asWhom, code)
        return 'deleted'
      }
    },
    [apple, deleteAccount],
  )

  // Only what stays the same from render to render, so a part that depends on it is not run again
  // when Apple's availability arrives: that one is handed out beside it.
  const session = useMemo(
    () => ({ caller, isSigningIn, removeAccount, sessionNow, signIn, signOut, sinceSignIn }),
    [caller, isSigningIn, removeAccount, sessionNow, signIn, signOut, sinceSignIn],
  )
  return { session, appleAvailable }
}

/** The session, as every other part of the app is handed it (#735). */
export type SessionPart = ReturnType<typeof useSession>['session']
