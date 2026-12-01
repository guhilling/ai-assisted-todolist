/**
 * Push notifications (#277), the app's side: registering this phone with the backend, which sends
 * to APNs and FCM itself when a task changes on another of the user's devices, and what a push does
 * when it arrives or is tapped. Only on the variants that have push (`variants.ts`); the dev build
 * has none. `doc/mobile/push.md` says how it works as a whole.
 */

/**
 * Android's channel for pushes: what its settings list them as, apart from the reminders'. The
 * build names it Firebase's default channel (`app.config.ts`), so a push shown while the app is not
 * running lands in it, though the backend's message names no channel.
 */
export const PUSH_CHANNEL = 'changes'
