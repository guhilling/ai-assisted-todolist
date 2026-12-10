import { useCallback, useEffect, useRef, useState } from 'react'
import type { ExactAlarmOffer, ReminderScheduler } from './notifications'
import type { Push, PushToken } from './push'
import type { Session } from './session'
import { withinTime } from './timeLimit'
import type { BoardPart } from './useBoard'
import type { SessionPart } from './useSession'

/**
 * How long clearing the reminders is waited for before the app goes on (#699): on a freshly booted
 * iOS simulator the notifications once never answered, and the start stayed on its spinner. It
 * takes some 50 ms when they do. Gone on, the clearing still finishes when they answer, before any
 * reminders scheduled after it: the reminders' requests take turns (`notifications.ts`).
 */
const CLEARING_REMINDERS_MS = 3000

/** What the reminders and push need from outside the app: the app's own dependencies of these names. */
export type RemindersDependencies = {
  /** The due-day reminders on the phone, and the permission they need (#273). */
  reminders: ReminderScheduler
  /** The offer to bring them on time with exact alarms, on Android (#665); none, and it is never made. */
  exactAlarms?: ExactAlarmOffer
  /** Push (#277), where the variant has it; none, and the phone is never registered. */
  push?: Push
  /** Where the backend is: the variant's. */
  baseUrl: string
}

/** What the app does with a push (#277): one arrived while it is in the foreground, or tapped. */
export type PushHandlers = {
  /** A push arrived while the app is in the foreground, where it shows nothing. */
  arrived(): void
  /** A push was tapped. */
  opened(): void
}

/**
 * The reminders with push (#273, #277, #665, #735): the offer of the reminders and of exact alarms,
 * and their answers; the reminders cleared with the session; and the phone registered for the
 * session's pushes, with the app told of each push. The same permission brings both, so they are
 * one part. Handed the session, whose check drops an answer that arrives after a sign-out (#428),
 * and the board, whose `keep` schedules the reminders for it.
 */
export function useReminders(session: SessionPart, board: Pick<BoardPart, 'keep'>, { reminders, exactAlarms, push, baseUrl }: RemindersDependencies) {
  const { sessionNow, sinceSignIn } = session
  const { keep } = board
  /** Whether the reminders may be offered (#273): they may be asked for, and the offer was not answered. */
  const [offerReminders, setOfferReminders] = useState(false)
  /** Whether exact alarms may be offered (#665): the reminders are on, they are not, and it was not answered. */
  const [offerExact, setOfferExact] = useState(false)
  /** Set once it is answered: a look begun before the answer, and ending after it, then offers nothing. */
  const exactAnswered = useRef(false)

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
    (signedIn: Session, token?: PushToken) => {
      if (!push) {
        return
      }
      const caller = { baseUrl, token: signedIn.token }
      const registering = token ? push.register(caller, token) : push.register(caller)
      registering.catch((failure: unknown) => {
        console.warn('This phone could not be registered for push', failure)
      })
    },
    [baseUrl, push],
  )

  /**
   * What a board loaded brings, at every load: the offers, if they may be made; and the phone
   * registered for push, which sends only what the backend does not know yet -- a new session's
   * registration, after every sign-in, or a new token (#277). Done once the offers are.
   */
  const loaded = useCallback(
    async (signedIn: Session) => {
      const offering = Promise.all([offerIfAsked(), offerExactIfWanted()])
      registerForPush(signedIn)
      await offering
    },
    [offerExactIfWanted, offerIfAsked, registerForPush],
  )

  /**
   * "Turn on": asks the platform for the notifications' permission, and schedules the reminders and
   * registers for push once it is given (#273, #277). Given after a sign-out -- the platform's
   * question still open as the session ran out -- it is the phone's, and nothing more is done for
   * the session that ended (#428): the next one's board offers what it may.
   */
  const turnOnReminders = useCallback(async () => {
    const signedOut = sinceSignIn()
    setOfferReminders(false)
    if ((await reminders.ask().catch(() => false)) && !signedOut()) {
      keep()
      void offerExactIfWanted()
      // The same permission brings the pushes (#277).
      const signedIn = await sessionNow().catch(() => null)
      if (signedIn) {
        registerForPush(signedIn)
      }
    }
  }, [keep, offerExactIfWanted, registerForPush, reminders, sessionNow, sinceSignIn])

  /** "Not now": the offer is not made again. */
  const declineReminders = useCallback(() => {
    setOfferReminders(false)
    reminders.decline().catch((failure: unknown) => console.warn('The declined offer could not be kept', failure))
  }, [reminders])

  /**
   * "Open settings": the system's setting for exact alarms. Allowed there, the return to the
   * foreground schedules the reminders anew, as exact ones (`Main.tsx`).
   */
  const allowExactAlarms = useCallback(() => {
    exactAnswered.current = true
    setOfferExact(false)
    exactAlarms?.allow().catch((failure: unknown) => console.warn('The setting for exact alarms could not be opened', failure))
  }, [exactAlarms])

  /** "Not now", to exact alarms: the offer is not made again. */
  const declineExactAlarms = useCallback(() => {
    exactAnswered.current = true
    setOfferExact(false)
    exactAlarms?.decline().catch((failure: unknown) => console.warn('The declined offer could not be kept', failure))
  }, [exactAlarms])

  /** Neither offer shown any more: the session they were made for has ended. */
  const forgetOffers = useCallback(() => {
    setOfferReminders(false)
    setOfferExact(false)
  }, [])

  /** No reminder outlives the session it was scheduled for -- waited for only so long (#699). */
  const clearReminders = useCallback(async () => {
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
  }, [reminders])

  return {
    offerReminders,
    offerExact,
    loaded,
    registerForPush,
    turnOnReminders,
    declineReminders,
    allowExactAlarms,
    declineExactAlarms,
    forgetOffers,
    clearReminders,
  }
}

/**
 * Listens for pushes (#277), where the variant has push: a push says a task changed on another
 * device, and the app is told of one arrived or tapped; a new token is registered as it comes, as
 * the session kept on the phone. Apart from the rest of the part, so the app can hand it what a
 * push starts once that is there.
 */
export function usePushListeners(
  session: SessionPart,
  push: Push | undefined,
  registerForPush: (signedIn: Session, token?: PushToken) => void,
  { arrived, opened }: PushHandlers,
) {
  const { sessionNow } = session
  useEffect(() => {
    if (!push) {
      return
    }
    const stops = [
      push.onArrival(arrived),
      push.onOpened(opened),
      push.onTokenChange((token) => {
        sessionNow()
          .then((signedIn) => signedIn && registerForPush(signedIn, token))
          .catch(() => undefined)
      }),
    ]
    return () => stops.forEach((stop) => stop())
  }, [arrived, opened, push, registerForPush, sessionNow])
}
