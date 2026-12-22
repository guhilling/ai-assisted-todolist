# Sharing into the app

Another app's **Share** offers TaskFest (#279): text, a link, an image or a PDF shared to it opens
**Add a task**, filled in, to be finished there — a due date chosen, at least. Android has it
(#355), and iOS through a share extension (#356). Why `expo-sharing`, and why the app reads only
the raw share, is in [decisions/mobile-app.md](../decisions/mobile-app.md).

## What is offered

- **Android** offers TaskFest for text and links, and for images and PDFs: one, or several at
  once (`app.config.ts`). A file of another type is not offered TaskFest at all.
- **iOS** offers it the same way, through a **share extension**: a small second app inside
  TaskFest that `expo-sharing`'s plugin generates. Its rule says which shares it is offered for,
  by type (`mobile/src/shareExtension.ts`): those whose every item is an image, a PDF, a link or
  text — a link or text that is not a file, so a `.txt` from the Files app is not offered. (Android
  offers it, as text, and the form then says the file's type is not taken.)
- **Android's share sheet says what it does**: *Create Task* — *Create Task (QA)* and *Create
  Task (Dev)* in the other builds, so that two installed side by side can be told apart
  (`mobile/src/variants.ts`). It is the label of the shares the app is offered for
  (`mobile/plugins/withShareLabel.ts`), which the share sheet shows beneath the app's name, as it
  shows Maps' *Add to …*.
- **iOS's share sheet shows the app**: TaskFest's icon and name — *TaskFest*, *TaskFest QA*,
  *TaskFest Dev* — in the row of apps, not the extension's own name: iOS 26 and 27 name every
  share extension there by its app. It is the row of icons, not the **Actions** list beneath it:
  that list is for action extensions, a different kind, which TaskFest does not have. A newly
  installed app may sit at the end of the row, or behind **More**. The extension is still called
  *Create Task* (`mobile/plugins/withShareExtensionName.ts`), where the plugin would call it
  "expo-sharing-extension", in case another iOS version or screen shows it.

## How a share reaches the app

- **On Android** the share starts the app, or reaches it running, as an intent; files come as
  links the app may read for as long as it runs, and are copied at once.
- **On iOS** the extension runs on its own, in the sending app's share sheet. It copies the files
  into an **App Group** — a folder TaskFest and its extension share, `group.<bundle id>` — each
  into a folder of its own, so two files of one name both arrive (expo-sharing does so since SDK
  58; before, `mobile/plugins/withShareExtensionName.ts` had to) — notes the share there, and
  opens TaskFest by its URL scheme. Apple offers an extension no public way to open its app; the
  one used here is the one every such library uses, and App Review may object
  to it. If it does, the fallback is an extension of the project's own, not built yet, that keeps
  the share and says *"Saved. Open TaskFest to finish it."*: the app's side would stay the same,
  since it looks for a share whenever it becomes active
  ([decisions/mobile-app.md](../decisions/mobile-app.md)).
- The App Group must be known to Apple, for the app and the extension, and both must be signed
  with it: [distribution.md](distribution.md) has the steps, and the check that a release keeps it.

## What a share becomes

`mobile/src/incoming.ts` turns a share into a task to add:

- **Text** is the description, cut to the 255 characters the backend takes
  (`TaskCreateRequest`'s `maxLength`, which a test compares).
- **A link** becomes a link on the task (#414), not part of the description: it waits in the form,
  listed with **×** like a picked file, and is added once the task exists, counted with the files
  against what a task holds. The page's **title**, where the sharing app gives one, arrives as
  text beside the link, so it is both the description and the link's title; a link shared alone
  leaves the description empty and is listed by its address. Nothing requests the link, so there is
  no preview of the page.
  - **Safari** hands the title to the extension in the item's attributed content text, which
    expo-sharing's template ignores; `withPageTitle` (`mobile/src/shareExtension.ts`) patches the
    template to pass it on.
  - **Chrome on Android** sends the title as the share's subject (`Intent.EXTRA_SUBJECT`), which
    expo-sharing drops; `mobile/patches/expo-sharing+<version>.patch` passes it on, applied by
    `patch-package` on every `npm ci`. Expo ships expo-sharing for Android precompiled, so
    `package.json` has it built from that patched source (`expo.autolinking.android.buildFromSource`);
    `src/patches.test.ts` fails if either is missing.
  - Text with a link inside it, as many apps share — "Read the article https://…" — stays text, as
    before: only a share that *is* a link becomes one.
- **Files** are copied into the app's cache, under `shared/`, and go up as soon as the form opens,
  to its draft, as picked files do ([files.md](files.md)): by the time the form is filled in, they
  are there, and Add only adds the task (#381).
  - A file the backend would refuse is refused at once, by the website's rule and in its words —
    one the sending app says is too large without being copied first, and a type the backend
    takes is preferred to another spelling of it (`image/jpg` of a `photo.jpg`).
  - A file that cannot be described or copied — its permission withdrawn, a damaged photo — is
    said to be unreadable, and the rest of the share stays.
  - A task takes two: of more, the first two are kept, and the form says which were left out.
  - An iPhone's HEIC photo becomes a JPEG.
- **A file's name** is the end of its link. Where that says the type — `Rechnung.pdf` — it is kept;
  otherwise the file is named by its type, `shared.png`. Android's Files app shares links that end
  in a document's number, so its files arrive as `shared.png` and the like.

## When the form opens

The app takes a share when it starts and whenever it comes back to the foreground, and opens the
form once the board can take it: the shares part, `mobile/src/useShares.ts` (#735), which
`TaskFestApp` tells when the board can. It is not handed the session: a share is no answer from
the backend, and waits through a sign-in. Until its form is closed, the share stays where the
platform keeps it (#432, `sharesFrom` in `mobile/src/incoming.ts`): it is read but not cleared, and
the files the iOS extension left are not let go, so an app the system ends meanwhile — while the
user signs in, or is off in another app for a password with the form open — finds it again when it
next starts. It is taken once a run, however often the app comes back meanwhile, and cleared once
its form is closed — added, cancelled, or closed by a sign-out — unless a newer share has replaced
it there. A share replaced there before its form ever opened, in a run that then ended, leaves its
files in the App Group: nothing names them any more. The platform keeps one share, so a share waiting behind another lives
only as long as the run. On Android the share is the intent that started the app, held in memory:
whether Android hands it over again to an app it ended depends on how the user comes back to it.

- **Signed out**, it waits for the sign-in.
- **Over the board kept on the phone**, which takes no change ([board.md](board.md)), it waits
  until the current board is there.
- **Over a form, the account sheet or an open image**, it waits until they are closed, so nothing
  typed is lost.
- **Behind another share**: shares wait in turn, none replacing another. Each opens a form of its
  own, so nothing typed into the last one carries over.

The copies go once the form is closed — added, cancelled, or closed by a sign-out — and none of
its files is uploading any more; copies the form does not keep go at once; and copies a run left
behind go before the next run's first share. On iOS the extension's own copies, in the App Group,
go when the share's form is closed, with their folders (`releaseShared` in `Main.tsx`).

## Tested

- `incoming.test.ts`: what a share becomes, names and refusals included; and that it stays with
  the platform until its form is closed (#432).
- `useShares.test.ts`: the shares part alone — the form each opens, in turn, and when its copies
  go.
- `TaskFestApp.sharing.test.tsx`: when the form opens, when the copies go, and when the share is
  let go where the platform keeps it.
- *CI: Mobile app*'s `board` share (`mobile/maestro/share/`): text sent to the app as another app
  sends it, and an image through the Files app's real share sheet, each added to the board.
- *CI: Mobile app*'s iOS build: the extension's name, its App Group, its rule evaluated against
  shares of each kind, and both signed with the App Group as a release signs them
  (`.github/scripts/check-share-extension.py`, `check-share-activation.swift`,
  `sign-with-app-group.sh`).
- *CI: Mobile app*'s iOS share (`mobile/maestro/ios/`, #380): that signed build on an iPhone 18 Pro
  simulator with the newest iOS on GitHub's `xcode-27` image (#658): the Safari flow taps by that
  screen, and the image's first iPhone, the iPhone Duo, puts Safari's buttons at the side. A photo
  shared from Photos and a page from Safari, each through the real share sheet, where *TaskFest Dev*
  must be offered and must open the app; the simulator's iOS asks first, and the flows let it. In
  Safari's sheet *TaskFest Dev* is tapped by its place on the screen, not by its name: the sheet is
  a scene of its own, Maestro reads its elements' places relative to it, and a tap by name landed
  above the sheet, which Safari took for a cancel (#395). No stack runs on the macOS runner, so it
  ends at the sign-in: whether the photo was kept is not checked there, and the way on to the board
  is the Android flows'. Nor could it be taken on to the form on a simulator (#814): taking the App
  Store's screenshots against the local stack (#813), a photo from Photos and a page from Safari
  reached the App Group and opened the app, but the board stayed and no form opened, with the app
  running or started afresh, while on an iPhone the TestFlight build opens it with either. The
  simulator's build differed in more than the device: the dev variant, with its own bundle id and
  App Group, signed ad hoc with an App Group no provisioning profile backs, and an App Transport
  Security exception for the stack. Why no form opened there, and whether any of these is the
  reason, was not followed further. Its screenshots, Maestro's debug output, the simulator's log for
  the share and any crash report of TaskFest's are the `maestro-output-ios` artifact.
- How that check copes with the simulator (#699): the simulator stumbles now and then, before any
  of TaskFest's code, and in a new way each month -- Maestro's driver starting too slowly or going
  away, Photos never finishing preparing the photo, Safari's share sheet staying blank, Maestro's
  XCTest runner losing the app in front (#401, #473, #500, #533). A rule for each, told from the
  logs, still left a third of the runs red, so there is one rule instead: `run-on-simulator.sh`
  runs a flow that failed again, up to three attempts, whatever the failure was. Every attempt after
  a failed one, the next flow's included, runs on a freshly restarted simulator, warmed up again, so
  it inherits nothing the failed one left. Each retry is a warning, and the step summary lists each
  flow's attempts with the line each one failed on, and the reason from the attempt's JUnit report
  unless that line already gives it: when Maestro's driver goes away, the console says only how long
  the flow ran. The one failure never run again is TaskFest crashing: macOS writes a crash report
  for a simulator's process as for any other, within seconds, and one naming TaskFest's bundle, the
  app's or the extension's, fails the run without a retry, even after a flow that passed. The runner
  looks for one after each attempt and once more at the end, so a crash is found after the attempt
  it came in, one in the warm-ups after the first attempt; a crash in the run's last seconds,
  reported after that last look, is not seen. A failure every time still fails, after three
  attempts; one of TaskFest's that comes and goes and is no crash passes on a retry, with a warning
  only, as Gunnar decided:
  [the decision](../decisions/mobile-app.md#the-ios-share-check-retries-every-failure-but-a-crash).
  Each flow makes its share once, and an attempt fails when nothing is handed over in 90 s. The
  flows wait up to 60 s for Photos' grid, 120 s for Safari's share sheet and 150 s for the sign-in,
  and `run-on-simulator.sh` starts the app until its sign-in shows and Photos until its grid does
  before the shares and after every restart (`warm-up-app.yaml`, `warm-up-photos.yaml`): a
  process's first start on a freshly booted simulator may take over a minute.
- What the check found in the app (#714): its start twice stayed on its spinner, waiting for the
  reminders of no session to be cleared, apparently with no answer from iOS's notifications service.
  Clearing the reminders is now waited for 3 s at most, at the start and at a sign-out, and finishes
  later if it must: the reminders' requests take turns, so it cannot undo the next session's. The
  simulator's log has `usernotificationsd` too, should it come again.
- Still tried by hand, on TestFlight: text shared on an iPhone, and a share taken on to the board
  signed in. A photo shared from Photos opens the form with it, also when the app was closed before,
  and a page from Safari opens it with its link (Gunnar, 2026-12-22, #814).
