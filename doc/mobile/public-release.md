# Public store release

What it takes to move the app from testers only to the stores' public listings (#608): Android
first, on Play's production track, which is done; then iOS, since Sign in with Apple (#281) is done.
App Store Review Guideline 4.8 asks an app with Google's sign-in to offer a login service with
privacy features beside it, limited data and a private email address among them, and Sign in with
Apple is that service.

**Android is public** since Google's review of the production release, v1.9.2, which Gunnar sent
on 2026-12-14: [TaskFest on Google Play](https://play.google.com/store/apps/details?id=de.hilling.taskfest).
How a later release goes public is in
[distribution.md](distribution.md#to-the-public-on-google-play). **iOS** is still on TestFlight;
what the App Store asks is below.

Only the prod app goes public, `de.hilling.taskfest`; the qa app stays with testers
([The prod app goes public on both stores; qa stays with testers](../decisions/mobile-app.md#the-prod-app-goes-public-on-both-stores-qa-stays-with-testers)).

Going public in each store is Gunnar's decision, and so are the listing's texts and screenshots and
the answers about data, which are statements of Hilling IT GmbH. This page lists what each store
asks for. The answers below were proposed by Claude, from the privacy policy and the code. Gunnar
confirmed Play's on 2026-11-22, those for push (#277) on 2026-12-02, and changed the target audience
on 2026-12-14, and decided on 2026-12-21 to declare the email address as shared with Gravatar. On
2026-12-22 he confirmed the App Store's and decided that the app goes public on iOS too.

## What has to come first

- **A public backend.** Done: prod has been open to everyone since #607 (2026-11-28), so any
  Google account can sign in to the app against it.
- **Play's developer verification** of the organization account, should Play Console ask for it:
  an organization registers with a D-U-N-S number and a website verified in Search Console
  ([Android developer verification](https://support.google.com/android-developer-console/answer/16561738)).
- **The target API level** is already met: Play takes new apps and updates only when they target
  Android 16 (API 36) since 31 August 2026
  ([target API level](https://support.google.com/googleplay/android-developer/answer/11926878)),
  and the release build targets 36, as the Expo SDK sets it.
- **No closed test.** Play's 12 testers for 14 days apply to personal accounts created after
  13 November 2023
  ([testing requirements](https://support.google.com/googleplay/android-developer/answer/14151465));
  Hilling IT GmbH's is an organization's. Play Console shows whether *Production* is unlocked.

## Play: App content

Play Console → *Policy and programs → App content*. Every declaration must be done before a
production release
([prepare your app for review](https://support.google.com/googleplay/android-developer/answer/9859455)).

| Declaration | What Play asks | Answer |
| --- | --- | --- |
| Privacy policy | A public web page, in the listing and in the app | The documentation site's privacy policy, which the app's Account sheet links already ([account.md](account.md)) |
| Ads | Whether the app shows ads | No |
| Advertising ID | Whether the app uses it; asked of every app targeting API 33 or later | No |
| Sign-in details (*App access* before) | How a reviewer gets past the sign-in | A Google account of the company's own, for review only, its address and password entered in Play Console only, never in the repository (see below) |
| Target audience | The age groups the app is for | 13 and over: a group under 13 would bring Play's Families policy, and a task list is not made for children. Play warns that some countries count 13 to 15 as children too, and leaves their law to the developer: see below. It is no age gate: anyone can still install the app |
| Appeal to children | Whether the app could appeal to children by accident | No: a task list in plain colours, with no games or characters. The mark's panda is the one thing a reviewer could read otherwise |
| Content rating | The rating questionnaire | No violence, no gambling, nothing shared between users, no location shared: the lowest rating in every region |
| Data safety | See below | See below |
| Account deletion | An in-app way, and a web link | The app's *Delete account* ([account.md](account.md)); the web link is the privacy policy's *Your rights*, which says how, and the website's own *Delete account* |
| News, government, financial features, health | Whether the app is one | No, to each |
| Sensitive permissions | A form for SMS, call log and the like | None needed: the app asks for notifications and the camera, and Android's photo picker needs no permission |

Google's minimum age for managing one's own account is 16 in Germany
([age requirements](https://support.google.com/accounts/answer/1350409)), so the younger part of
the audience signs in with an account a parent supervises in Family Link; whether such an account
can sign in to TaskFest has not been tried. The privacy policy and the terms say nothing about
minors, and stay so (Gunnar, 2026-12-14): the app is free and holds only a person's own tasks.

Play's reviewers sign in with details the developer gives them: for a sign-in with Google, "provide
all account information with detailed instructions", details that are "reusable, and valid
regardless of user location", that bypass a 2-step verification code, and are in English
([sign-in details for review](https://support.google.com/googleplay/android-developer/answer/15748846)).
So the review account has no 2-step verification, and its password does not expire. Since the
website is open to everyone (#607), it need not be one of the Google console's test users.

Google may still challenge a sign-in from a device or place it does not know, and the help pages
we read name no way to turn that off. It did, during the review of 1.9.4's promotion (2026-12-22):
Google blocked sign-ins with the account's right password and sent security alerts to its recovery
address, most likely the reviewers'. Since any Google account can sign in, the sign-in details
therefore end with "Any Google account can sign in. If Google blocks the one provided, please use
your own.", so that a blocked review account does not stop a review. Should a review fail anyway,
the sign-in details can be changed in Play Console and the app sent for review again
([prepare your app for review](https://support.google.com/googleplay/android-developer/answer/9859455)).

Gunnar's steps, before the app is submitted for production:

1. Create the account in the company's name, without 2-step verification.
2. Sign in to TaskFest on prod with it once, and add a few sample tasks for the reviewer to see.
3. Sign in with it on another device too, to see whether Google challenges it.
4. Enter its address and password, with instructions in English, in Play Console under *App content
   → Sign-in details* (*App access* before), and nowhere else, with the sentence above.
5. Keep it working after the release: a changed password goes into Play Console too.

The account deletion policy asks for both ways because the app lets a person create an account:
"provide users with an in-app path to delete their app accounts and associated data", and "a web
link resource where users can request app account deletion and associated data deletion"
([account deletion](https://support.google.com/googleplay/android-developer/answer/13327111)).
The web link must name the app or the company as the listing does, and work without the app.

## Play: Data safety

What the app and its backend collect, as the privacy policy ([privacy.md](../privacy.md)) says
it ([data safety](https://support.google.com/googleplay/android-developer/answer/10787469)).
"Collected" is anything that leaves the phone, the backend included; data processed for the
company by its processors (AWS, Hetzner, Google's Firebase Cloud Messaging) is not "shared".

**For the whole app:** all data is encrypted in transit (HTTPS only); users can ask for
their data to be deleted (*Delete account*, in the app and on the website).

| Data type | Collected / shared | Required | Purposes | Because |
| --- | --- | --- | --- | --- |
| Personal info → Email address | Collected and shared | Required | Collected: app functionality, account management; shared: app functionality | Every account is keyed by it; shared with Gravatar as a hash, where the sign-in brings no picture (below) |
| Personal info → Name | Collected | Required | Account management | Google sends it at sign-in, and it is kept with the session; the app does not show it |
| Personal info → User IDs | Collected | Required | Account management, analytics | The account's identifier at Google or Apple, kept with the session; the usage statistics count distinct users by it, from the sign-in's log line (#781) |
| Personal info → Other info | Collected | Required | Account management | The address of the profile picture Google sends, kept with the session; the app does not show it |
| Photos and videos → Photos | Collected | Optional | App functionality | Images attached to tasks |
| Files and docs | Collected | Optional | App functionality | PDFs attached to tasks, and every file's name |
| Other user-generated content | Collected | Required | App functionality | The tasks themselves; a changed task's description also goes to FCM in its notification |
| Device or other IDs | Collected | Optional | App functionality | Once notifications are allowed: the installation identifier and push token the app registers, and the Firebase installation ID that Firebase Cloud Messaging creates and sends when the app asks for the token; never before (`mobile/src/firebaseAutoStart.ts`) |
| App info and performance → Diagnostics | Collected | Required | App functionality, analytics, fraud prevention and security | The technical log of each request, kept 90 days, and 30 at Hetzner: for running the app securely and finding the cause of errors, which Play counts as analytics |

Not declared: **approximate location**, because the IP address in the technical log is never turned
into a place, which is what Play's location type asks about; and **app interactions**, because the
app records nothing of what a person does in it beyond the requests in the technical log: no
analytics tool, nor tracking of any kind. **Shared is only the email address, with Gravatar**, a
case the answers given before #731 did not foresee: since then the app calls `GET /api/auth/me` for
the board's avatar too, and where the sign-in brings no picture, the backend looks for one at
Gravatar by a hash of the address, and the phone loads it from there (privacy policy, *Profile
pictures*). A Google sign-in brings a picture for nearly every account, so on Android this is rare.
Gunnar decided to declare it (2026-12-21, #608), as in the table, for app functionality; on the App
Store the same, below. Reminders are scheduled on the phone and never leave it. **Firebase Cloud
Messaging is Google processing for the company**, under Firebase's data processing terms, so what
goes through it is collected, not shared. Firebase's user agent, which its SDK sends with the
installation ID (the app's version, the phone's model, brand and Android version), is not declared:
Firebase says it is never linked to a user or device identifier ([Firebase's disclosure for
Play](https://firebase.google.com/docs/android/play-data-disclosure)).

## Play: Store listing

Play Console → *Grow users → Store presence → Main store listing*
([preview assets](https://support.google.com/googleplay/android-developer/answer/9866151)):

| Asset | What Play takes | Where it comes from |
| --- | --- | --- |
| App name | 30 characters | "TaskFest" |
| Short description | 80 characters | `mobile/assets/store/<en, de>/short-description.txt` |
| Full description | 4,000 characters | `mobile/assets/store/<en, de>/full-description.txt` |
| App icon | 512 × 512 PNG with alpha, up to 1 MB | `mobile/assets/store/play-icon.png`, which `render-icons.sh` renders from the app's own |
| Feature graphic | 1024 × 500, JPEG or PNG without alpha; required | `mobile/assets/store/feature-graphic.png`, rendered the same way: the mark and the name beside a task list, with no other text, so it serves both languages |
| Phone screenshots | 2 to 8, JPEG or 24-bit PNG without alpha, 9:16 or 16:9, each side 320 to 3,840 px | `mobile/assets/store/<en, de>/1-board.png` to `6-dark.png`, in this order |
| Contact email | Required, and shown on the listing | The privacy policy's contact address, which is public already |

Both languages the app speaks get a listing of their own: English is the default language, German a
translation of it in Play Console. Gunnar approved the texts on 2026-11-22, and on 2026-12-14 the
privacy line's "no analytics tools in the app" ("keine Analysewerkzeuge in der App"): the words "in
the app" are needed, since the backend's log counts sign-ins (#781).

The screenshots show the app on an Android emulator, with example tasks and named as in production,
against the end-to-end stack (#608). They were taken again on 2026-12-11 in the website's look
(#731), by Maestro flows on a CI emulator with SystemUI's demo mode for a clean status bar at 10:00;
those flows were thrown away afterwards. `4-time-zone` was taken once more on 2026-12-14 with the
same flows, recovered from git's history and thrown away again, their last commit e1298ef (#782),
when the picker began to name a zone by its city, "Tokyo (Asia)" (#764). The German shot spells the
city two ways, "Anruf mit Tokio" and "Tokyo (Asia)", as intended: the zone names are English in
every language. The reminder's lock screen, which shows the notification rather than the app, is
still November's: its network provider's name is blurred away, since Play asks for none, and the
emulator's wallpaper, which is Google's, is dimmed to black; the emulator's clock was set so that it
reads 8:00, the reminder having come late.

Both listings link the terms of service ([terms.md](../terms.md)) beside the privacy policy, in the
full description: Play has no field of its own for them.

The description's closing note no longer calls TaskFest a "demonstration" or says there is "no
promise that it is available" (Gunnar, 2026-12-22): it calls it a free, non-commercial project,
built with the help of AI, and leaves what it promises to the terms, which are unchanged. The App
Store's Guideline 2.2 asked for that (below), and both stores' texts say the same. They speak of a
*device* rather than a phone, since the App Store's is the iPad's listing too (Gunnar, 2026-12-22);
Play's short description keeps its phone. On Play the new texts take effect once Gunnar enters them
in both languages under *Main store listing* and Google has reviewed the change: the first of his
steps for iOS below.

## Permissions on the listing

`SYSTEM_ALERT_WINDOW` comes with Expo's template, and the listing would show it as drawing over
other apps: `android.blockedPermissions` in `mobile/app.config.ts` takes it out of the release
builds. `VIBRATE`, the template's too, stays: it is a normal permission, which nobody is asked for;
whether the reminders need it has not been checked. `SCHEDULE_EXACT_ALARM` is the app's own
([reminders.md](reminders.md#on-time-on-android)), granted on install up to Android 13 and by the
user in the system settings from 14 on; Play asks for a declaration of `USE_EXACT_ALARM` only, which
the app does not have
([Play's policy](https://support.google.com/googleplay/android-developer/answer/16558241)).
The storage permissions are for Android 12 and older only (`maxSdkVersion` 32).

## iOS: App Store

Sign in with Apple has been in the app since #281 and on prod since #642 (both 2026-11-29), so
Guideline 4.8 is met, and the iOS app can follow Android. The answers below were Claude's
proposals, from the privacy policy, the code and the Play answers above; Gunnar confirmed them and
decided to go public on iOS on 2026-12-22.

### What has to come first

- **Sign in with Apple, and its revocation.** Done: deleting an account that signed in with Apple
  revokes TaskFest at Apple (#635), which Guideline 5.1.1(v) asks of an app with Sign in with Apple
  beside its in-app deletion.
- **The SDK.** Apple takes uploads since 28 April 2026 only when built with Xcode 26 or later
  against the iOS 26 SDK
  ([upcoming requirements](https://developer.apple.com/support/upcoming-requirements/)). Every
  release reaches TestFlight, which goes through the same upload, so the release build meets it.
- **Export compliance** needs no answer: the app declares that it uses no non-exempt encryption
  ([distribution.md](distribution.md)).
- **The app's name.** The App Store record is called "TaskFest AI Demo", as the Play app was until
  Gunnar renamed it in December 2026 (#608). It becomes "TaskFest" (Gunnar, 2026-12-21). A name on
  the App Store belongs to one app only; whether "TaskFest" is free shows when it is entered under
  *App Information*.
- **Not a demo, to App Review.** Guideline 2.2 says demos, betas and trial versions do not belong
  on the App Store. "Demo" in the name, and the description's "non-commercial demonstration" with
  "no promise that it is available", invite that reading, though the app is complete and free.
  So the name is "TaskFest", and the description's note says what TaskFest is without the word,
  on Play too, the terms keeping what they say about availability (Gunnar, 2026-12-21 and 22).
- **Trader status** under the EU's Digital Services Act: App Store Connect asks it once per account,
  under *Business*, and without it the app is not distributed in the EU. Play's answer was trader
  (#608, 2026-12-14); the same here, which shows the company's address, phone and email on the EU
  listing.
- **No Paid Apps agreement**: a free app needs only the Program License Agreement, which the
  account holder accepts already for TestFlight.

### App Store Connect: the listing

*Apps → TaskFest → App Information* for the app, and the version's page (*iOS App → 1.x*) for
the rest. English is the primary language and German a localization, each with its own texts and
screenshots, as on Play.

| Field | What App Store Connect takes | Answer |
| --- | --- | --- |
| Name | 30 characters, unique on the App Store | "TaskFest", see above |
| Subtitle | 30 characters, optional | "Tasks with dates and reminders"; German "Aufgaben, Termine, Erinnerung" |
| Description | 4,000 characters | `mobile/assets/store/<en, de>/ios/description.txt`: Play's `full-description.txt` with the sign-in sentence for iOS, "You sign in with your Google account or your Apple Account." / "Du meldest dich mit deinem Google-Konto oder deinem Apple Account an." A change to one changes the other |
| Keywords | 100 characters, comma-separated, not repeating the name or the category | "to-do,todo,tasks,task list,reminder,due date,planner,checklist,organizer,deadline,time zone"; German "Aufgaben,To-do,Aufgabenliste,Erinnerung,Termin,Fälligkeit,Planer,Checkliste,Zeitzone" |
| Support URL | Required: a page with a way to reach the developer | hilling.it's contact page, with the address and a form: <https://www.hilling.it/en/kontakt/>; German <https://www.hilling.it/kontakt/> (Gunnar, 2026-12-21) |
| Privacy Policy URL | Required | The documentation site's privacy policy, as on Play |
| Category | Primary, and an optional secondary one | Productivity, no secondary |
| Copyright | Shown on the listing | "2026 Hilling IT GmbH" |
| Content rights | Whether the app contains, shows or accesses third-party content, and if so, whether it has the rights | Yes, with the rights: the only such content is each person's own picture, loaded from Google or Gravatar, where they put it, and shown to them alone |
| Price and availability | Price tier, countries and regions | Free, everywhere but China mainland, where an app needs a government filing number (ICP) |
| iPhone screenshots | 1 to 10, the 6.9-inch size: 1320 × 2868, 1290 × 2796 or 1260 × 2736 portrait; JPEG or PNG without alpha | `mobile/assets/store/<en, de>/ios/iphone-1-board.png` to `iphone-5-dark.png`, in this order: the Play listing's six but the share, taken again on iOS (below) |
| iPad screenshots | The 13-inch size, 2064 × 2752 or 2048 × 2732, only for an app that runs on iPad | `mobile/assets/store/<en, de>/ios/ipad-1-board.png` to `ipad-5-dark.png`, the same five |

Apple scales the largest iPhone size down for the smaller ones, so one size is enough
([screenshot specifications](https://developer.apple.com/help/app-store-connect/reference/app-information/screenshot-specifications/)).
The Play screenshots show Android's status bar and system sheets, which is why they are taken again.

They were taken on 2026-12-20 in the iOS Simulator, on an iPhone 17 Pro Max and a 13-inch iPad Pro
(M5), iOS 27.2, against the end-to-end stack in Podman on a Mac: GitHub's macOS runners have no
container runtime for it. The app is the dev build, named as in production, and each language had
its region too (`AppleLocale` `en_GB` or `de_DE`), so that a date reads "Sun 20 Dec" in English.
Their scripts were thrown away afterwards, their last commit c587119 (#813), which a squash merge
leaves off `main`: `git fetch origin pull/813/head` brings it back. Its `prepare.sh` says what
they need, but for the region:
`docker-compose` as Podman's provider, an exception in the build's App Transport Security for the
stack's `s3.localhost` file links, and the iPad set to Full-Screen Apps so that no window grip
shows. Where they differ from Play's:

- **The reminder** is a real one on the lock screen, at the clock's own time, rather than the
  08:00 summary: the Simulator's clock is the Mac's. Apple's own wallpaper stays, undimmed.
- **The share is left out.** In the Simulator the extension keeps the file in the App Group and
  opens the app, but the app never picks the share up there, unlike on an iPhone (#814), so the
  form it opens cannot be shown. What can be is iOS's share sheet over Photos, TaskFest among its
  apps: Apple's screen, with no part of TaskFest's but its icon, which Guideline 2.3.3's "the app
  in use" speaks against, and some of its words stayed English in German.
- **The status bar** reads 10:00 on the iPhone; the iPad's shows its date too, and the Simulator
  names the wrong weekday for an override, so it keeps the real time there.
- **The reminders are JPEG**, their wallpaper's gradients being 5 MB as PNG; the rest are PNG,
  without the alpha channel Apple refuses.

### iPad

The app supports tablets (`supportsTablet` in `mobile/app.config.ts`), so the listing needs 13-inch
iPad screenshots, and App Review may test the app on an iPad. Turned off, the app still runs on an
iPad, scaled up from its iPhone layout, and needs no iPad screenshots. **The choice has to be made
before the first public release:** App Store Connect refuses a later build that supports fewer
devices than the version already on the App Store, so iPad support could not be dropped afterwards.

Gunnar kept it (2026-12-20). On the 13-inch Simulator the app shows its phone layout, as wide as
the screen; a layout of its own for the iPad, more like the website's on a desktop, is #810.

### App Privacy

*App Privacy → Data Types*: what the app and its backend collect, in Apple's categories
([app privacy details](https://developer.apple.com/app-store/app-privacy-details/)). Apple counts
as collected what leaves the phone and is kept longer than it takes to answer the request, the
backend included. Every type below is **linked to the user**, since it is kept with the account,
and **none is used for tracking**: the app shows no ads and shares nothing with data brokers.

| Data type | Purposes | Because |
| --- | --- | --- |
| Contact Info → Email Address | App Functionality | Every account is keyed by it; with Apple's *Hide My Email*, an address Apple forwards |
| Contact Info → Name | App Functionality | Google sends it at sign-in, and it is kept with the session; Apple sends none |
| Identifiers → User ID | App Functionality, Analytics | The account's identifier at Google or Apple; the usage statistics count distinct users by it (#781) |
| User Content → Photos or Videos | App Functionality | Images attached to tasks |
| User Content → Other User Content | App Functionality | The tasks themselves, and PDFs attached to them with every file's name |
| Identifiers → Device ID | App Functionality | Once notifications are allowed: the installation identifier and APNs' push token the app registers |
| Diagnostics → Other Diagnostic Data | App Functionality, Analytics | The technical log of each request, kept 90 days, and 30 at Hetzner, as on Play |
| Other Data | App Functionality | The address of the profile picture Google sends, kept with the session |

Not declared, as on Play: **location**, because the IP address in the technical log is never
turned into a place; **usage data**, because the app records nothing of what a person does in it
beyond the requests in the log. On iOS the app has no Firebase: its notifications go to APNs
directly ([push.md](push.md)), so Firebase's installation ID, which Play's answers name, is not
collected here.

**Gravatar**, which Apple counts too, since it asks for what third parties collect: a sign-in with
Apple never brings a picture, so for every such account the backend looks for one at Gravatar by a
hash of the address, and the phone loads it from there, which gives Gravatar its IP address (privacy
policy, *Profile pictures*). That is the email address again, for App Functionality, and no
tracking: the picture is shown to its owner only. To be declared, as on Play (Gunnar's decision,
2026-12-21, #608).

### Age rating

The questionnaire under *App Information → Age Rating*
([age ratings](https://developer.apple.com/help/app-store-connect/reference/app-information/age-ratings-values-and-definitions/)):
**None** for every kind of content, and **No** to each capability: no unrestricted web access, no
content shared between users, no messaging or chat, no social media features, no shared location,
no advertising, no dating, no medical or wellness topics, no gambling, no contests. That gives the
lowest rating, 4+. It is no statement about the audience: Play's *13 and over* stays the company's
answer about who the app is for, and on the App Store, too, anyone can install it.

### App Review

*App Review Information* on the version's page: *Sign-in required* ticked, the **Google review
account of the Play review** as user name and password, entered there only and nowhere else, as on
Play. A reviewer may also use *Sign in with Apple* with an Apple Account of their own. The contact
person is Gunnar, with a phone number App Review can call; the notes, in English:

```text
TaskFest signs in with Google or with Apple. The sign-in details above are a Google account made for review. It has no 2-step verification. Any Google account can sign in, so if Google blocks the one provided, please use your own. You can also use "Sign in with Apple" with any Apple Account.

1. Open the app and tap "Sign in with Google".
2. Sign in with the account above in the sheet that opens.
3. The board opens, with sample tasks; with an account of your own that is new to TaskFest, it opens empty. Every feature is available from there; nothing is paid for or locked.

To add a task, tap "Add a task". To attach a file, tap a task and scroll down to "Choose a file". To sign out or to delete the account's data, tap the round avatar at the top right: the account's picture, or its initials. If you delete it, signing in again starts with an empty board; please add a task of your own then.
```

Play's review uses the same account, and the notes invite a reviewer to delete its data, so the
sample tasks may be gone by the time App Review signs in. Google may block the account's sign-in
from App Review's devices as it did Play's (above), hence the way around it in the notes.

The version is released by hand after approval (*Manually release this version*), so the public
release is a step of its own, as on Play.

### Steps

Claude's are done: the screenshots (#813) and the iOS description, in a file of its own. The
support URL is hilling.it's, so TaskFest has no support page of its own.

Gunnar's, after entering the description's new text on Play too, in English and German, and
sending that change for review (above):

1. Decide: going public on iOS, the app's name and the description's note (Guideline 2.2), the
   support URL, and the answers on this page. Done (2026-12-21 and 22).
2. Check the trader status under *Business* in App Store Connect.
3. Enter *App Information*: name, subtitle, category, content rights, age rating, privacy policy
   URL, and *App Privacy*, then *Publish* the privacy answers.
4. Enter the version's page: screenshots, description, keywords, support URL, copyright, and *App
   Review Information*; *Pricing and Availability*.
5. Sign in to TaskFest with the review account and check the sample tasks are there; if a review
   deleted them, add four or five again, as for Play.
6. Choose the build: the prod build of the release that is to go public, from TestFlight. *Add for
   Review*, then *Submit for Review*.
7. Once approved, *Release this version*. Then the docs follow, as for Play.
