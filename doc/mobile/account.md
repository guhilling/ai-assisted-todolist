# The account

What the website keeps in its header and footer, in the app (#275): who is signed in, signing out,
deleting the account, and the legal pages. The avatar at the head of the board (#731), whose name
is **Account** to a screen reader, opens it as a sheet over the board.

## What it does

- **Who is signed in** — the address from the ID token's `email` claim, the one the backend keys
  the account by: kept beside the app session the ID token was traded for, which names none
  ([sign-in.md](sign-in.md#app-sessions)).
- **Sign out** — ends the app session at the backend, without waiting for it (#281), forgets the
  session on the phone (the tokens in the keychain) and everything shown for it, and goes back to
  the sign-in. Like the website's sign-out it leaves the provider's own session alone: it is not an
  RP-initiated logout, so signing in again may not ask for a password.
  The board kept for reading offline ([board.md](board.md)) with its files' previews, and the
  scheduled reminders ([reminders.md](reminders.md)) go with it, and whatever else the app comes
  to keep for a signed-in user is removed in the same place,
  `signOut` in `mobile/src/TaskFestApp.tsx`, which every way to the sign-in goes through — a
  session the backend turns away too. A lookup of the session under way is waited for before the
  keychain is cleared, and a start or a load begun before the sign-out gives up, so neither signs
  back in. Once a sign-out has begun, a session asked for while the keychain is being cleared is
  none (#428). A keychain that refuses a delete is logged and the sign-out goes on; the next start
  then finds the session it kept. Nor does anything answered for the account signed out of reach whoever signs in next. A change, an upload
  or a link the backend answers late is dropped: not shown on the next board, not kept on the
  phone, no reminder scheduled, and no reason to sign the next account out. The files still
  waiting to go up are not sent as the next account. The same goes for a file being opened, a
  delete of the account and a draft's uploads, and for anything begun while a sign-out is still
  under way: it belongs to the account being signed out of.
  While the sheet is open, coming back to the foreground does not start the app over: its own
  legal links leave the app, and a half-typed confirmation would be lost.
- **Delete account** — the website's confirmation, in its words: everything goes, for good, and
  the delete button stays disabled until the signed-in address is typed (in any case, with any
  spaces around it: the website's own rule, `frontend/src/confirmsEmail.ts`). It calls the
  website's endpoint, `DELETE /api/account`, with the app session's token (#281),
  then signs out and says the account was
  deleted; signing in again starts a new, empty one. An account signed in with Apple is deleted
  only once Apple confirms it (#635): the backend answers 428, Apple's sheet comes up once more,
  and the code it issues goes with a second delete, so that the backend revokes TaskFest at Apple
  ([authentication.md](../authentication.md#app-sessions)). Turning the sheet away keeps the
  account, and the sheet offers the delete again. A
  refused delete closes the question and says why; a session that has ended leads to the sign-in,
  as any change does ([board.md](board.md)). While the delete is on its way the sheet offers
  nothing else: no sign-out, and it cannot be closed, so a late answer can never sign out a
  session started in the meantime.
- **Imprint, privacy policy, terms** — the published pages, in the user's language, opened in the
  browser, and which release this is ("Development build" for a build from a branch). They are on
  the sign-in too, so they are reachable before signing in: the stores ask for the privacy policy
  to be one tap away inside the app. Apple also asks for an app with accounts to offer deleting
  one inside it (App Store Review Guideline 5.1.1(v)), which is why this came before distribution.

## Code and tests

| Piece | Where |
| --- | --- |
| What the sheet shows, and its confirmation | `mobile/src/AccountScreen.tsx` |
| The legal links and the release, and the link to the documentation (#384) | `mobile/src/LegalLinks.tsx` |
| Signing out and deleting | `mobile/src/TaskFestApp.tsx` |
| What a failure leads to | `failed` in `mobile/src/useBoard.ts` |
| The session's part of both: forgetting it, ending it at the backend, Apple's confirmation (#735) | `mobile/src/useSession.ts` |
| The board's part of a sign-out: its view forgotten, the sign-in shown | `mobile/src/useBoard.ts` |
| The files' part of a sign-out: the image open, the links asked for, the copies opened in the phone's viewer, and no upload shown | `forgetFiles` and `forgetShown` in `mobile/src/useFiles.ts` |
| A share's form closed by a sign-out: its copies let go, and the share with the platform (#432) | `mobile/src/useShares.ts` |
| The reminders' part of a sign-out: none scheduled any more, waited for only so long (#699), and neither offer shown | `clearReminders` and `forgetOffers` in `mobile/src/useReminders.ts` |
| The request | `deleteAccount` in `mobile/src/api.ts` |
| The addresses of the legal pages and the documentation, shared with the website | `frontend/src/links.ts` |

The behaviour is tested in `mobile/src/TaskFestApp.account.test.tsx`; `mobile/maestro/account.yaml`
opens the sheet, asks to delete and keeps the account, and signs out on an emulator. The backend's
`BearerTokenTest` checks that the app's token can delete its own account.
