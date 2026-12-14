# Privacy policy

*Deutsche Fassung: [Datenschutzerklärung](datenschutz.md)*

This policy covers TaskFest, the task list at `taskfest-qa.cloud.hilling.de` and `taskfest.cloud.hilling.de`
(“the application”), and this documentation site. It describes what the application actually
does, and changes in the same change as the behaviour it describes.

The application is a non-commercial demonstration project of Hilling IT GmbH. Anyone with a Google
account or an Apple Account can sign in at `taskfest.cloud.hilling.de`.
`taskfest-qa.cloud.hilling.de` is its test environment, for invited testers, who sign in there with
Google; it may be changed or reset at any time. There, two test accounts also sign in, which
automated tests use. They belong to no person and hold only what those tests create and delete
again.

## Who is responsible

Hilling IT GmbH — its address, managing director and register entry are in its
[imprint](https://www.hilling.it/impressum/).

Email: demo-apps[at]hilling.de (written this way against spam: replace `[at]` with `@`)

Write to that address for anything in this policy, including every request under “Your rights”
below.

## What is processed, why, and for how long

### Signing in with Google

You sign in with your Google account. With your consent on Google's own screen, Google tells the
application your **email address**, your **name**, the address of your **profile picture**, and
an identifier for your account.

- **Your email address** is stored, with the time your account was first created. It is what
  your tasks belong to.
- **Your name and picture** are used only to show you who you are signed in as. They are taken
  from Google's sign-in token when you sign in and kept with your session, **never with your
  tasks**; they are deleted when the session ends: on the website at the latest seven days after
  you signed in, in the app at the latest 30 days after.

Legal basis: Art. 6(1)(b) GDPR, providing the application you asked to use. Kept until your
account is deleted.

### Testing on `taskfest-qa`

At `taskfest-qa.cloud.hilling.de`, you can sign in with Google only once you are invited as a
tester. To invite you, the operator enters your Google account's **email address** in the list
of test users in Google's console, which Google checks when you sign in there. Nothing else is
entered.

Legal basis: Art. 6(1)(b) GDPR, the testing you agreed to take part in. Kept until you ask to stop
testing, or until the test environment's project at Google is deleted.

### Signing in with Apple

At `taskfest.cloud.hilling.de`, you can also sign in with your Apple Account, on the website and in
the TaskFest app on the iPhone.
The application asks Apple only for your **email address**, which Apple sends with an identifier for
your account. It asks for no name, and Apple sends no picture, so no name is shown.

- **Your email address** is stored as for Google, above. If you choose Apple's *Hide My Email*,
  it is an address Apple creates, which forwards to yours. The application sends no email to it,
  and it counts as an account of its own, separate from one under your own address.
- **Your Apple identifier** is kept with your session, as described under *The session cookie*, in
  the technical log, and while you confirm deleting your account, as described under *Your rights*.

Legal basis: Art. 6(1)(b) GDPR. Kept until your account is deleted. What happens at Apple when
you delete it is described under *Your rights*.

### Your tasks

What you enter: each task's description, due date, due time and its time zone if you give one,
importance and state. Nobody but you can see your tasks in the application.

Legal basis: Art. 6(1)(b) GDPR. Kept until you delete them, or your account is deleted. A
completed task is deleted a week after it was completed.

Please do not enter sensitive information (for example health data, or other people's personal
data) — this is a demonstration, and it is not built or operated for such data.

### Files you attach to tasks

What you attach: PDFs and images, at most 10 MB each, two per task and five in all, with their
names, types and sizes. The files are stored in Amazon S3 in AWS's Frankfurt region, encrypted;
their names, types and sizes are stored with your tasks. Your browser sends a file straight to
storage and fetches it from there, through links the application creates for you alone and which
stop working after a few minutes. Nobody but you can open your files in the application, and they
are never public.

Legal basis: Art. 6(1)(b) GDPR. Kept until you remove the file or delete its task, its task is
deleted a week after it was completed, or your account is deleted. A deleted task's files are kept
for ten more minutes so that the deletion can be undone, then deleted; a file whose upload never
finished is deleted after an hour. Stored files are not backed up: once deleted, a file is gone.

The same request applies to files as to tasks: please attach nothing sensitive.

### The session cookie

Signing in sets **one cookie**, which keeps you signed in. It holds only a random value that names
your session on the server; your sign-in tokens are not kept. The session itself — your email
address, name, picture address and your account's identifier at Google or Apple — is stored in the
application's database until it ends: when you sign out, after eight hours without use, and at the
latest seven days after you signed in. During sign-in itself, and while you confirm deleting your
account with Apple on the website, a second cookie exists for at most ten minutes, to check that
Google's or Apple's answer belongs to this sign-in or confirmation. Both are technically necessary
for the application to work, which is why no consent banner is shown (§ 25(2) no. 2 TDDDG).

The TaskFest app can keep you signed in without a cookie: once you have signed in, it receives a
random value like the one in the session cookie, which names your session on the server. The app
keeps it on your device and sends it with every request. That session holds the same as a website
session, and is stored until it ends: when you sign out in the app or delete your account, and at
the latest 30 days after you signed in. Here too, your sign-in tokens are not kept.

A session that has expired, and what belongs to it, is no longer used from that moment; the
database deletes it automatically, usually within a few days.

There are **no** analytics, advertising or tracking cookies, and no analytics or tracking scripts
of any kind.

The language you choose in the footer is remembered by your browser, in its local storage; it is
not sent to the application.

### Notifications of changed tasks

If you allow notifications in the TaskFest app, a change to one of your tasks is announced on your
other phones and tablets signed in to your account, for example "Added: Buy milk"; the device that
made the change gets none. You can switch them off in your device's settings at any time; on
Android, the channel *Changed tasks* switches off these alone and leaves the reminders of due
tasks.

- **What the app registers:** once notifications are allowed, the app sends the application an
  identifier it created for this installation, your device's platform (iOS or Android), the push
  token your device's push service issued to the app, and the app's language. They are stored with
  your account, tied to the app's session, and deleted when that session ends (see *The session
  cookie*), or earlier when the push service reports the token as no longer valid.
- **The installation identifier** is a random value, which the app keeps on your device so that a
  reinstalled app counts as the same device, and sends nowhere but to the application. On Android
  it is deleted with the app; on an iPhone or iPad it stays in the device's keychain even after the
  app is deleted, until the device is reset.
- **What a notification carries:** the title "TaskFest", what happened, the task's description and
  the task's internal number. The application hands it, with the push token, to Apple's push
  service (APNs) for an iPhone or iPad, or to Google's Firebase Cloud Messaging (FCM) for an
  Android device, which deliver it. Depending on your device's settings, the notification, and with
  it the task's description, can be seen on the lock screen.
- **Firebase on Android:** the Android app contains Firebase Cloud Messaging. Once you have
  allowed notifications, it registers the installation with Google when the app first asks for its
  push token, and again whenever Firebase renews the token: it creates a Firebase installation
  identifier and sends it with the app's version and your device's model, brand and Android
  version. Before that, and if you never allow notifications, it does not contact Google. How long
  Google keeps the identifier is described in
  [Privacy and Security in Firebase](https://firebase.google.com/support/privacy).
- **The log of sending** records, for each change, the task's internal number and what happened
  to it, and for each device the installation identifier, the platform and whether the push
  service accepted the notification, or why not; never the task's description and never the push
  token. It is kept as described under *Technical logs*.

Legal basis: Art. 6(1)(b) GDPR, delivering the notifications you asked for by allowing them.
Keeping the installation identifier on your device, reading the push token and Firebase's
registration are strictly necessary for this service (§ 25(2) no. 2 TDDDG).

### Technical logs

Every request passes through Amazon Web Services' content delivery network and its API gateway,
and reaches the application. These record technical data such as the time, the requested
address, your IP address, your browser's identification, and whether the request succeeded. The
application's own log is kept for 30 days for `taskfest-qa` and 90 days for `taskfest`. It is
also sent to a monitoring server at Hetzner and kept there for 30 days; it holds your sign-in
identifier, but neither
your IP address nor the content of your tasks.

From this log we also compute usage statistics, such as how many people sign in each day or
week. Only these totals are evaluated; no individual user's activity is looked at.

Legal basis: Art. 6(1)(f) GDPR — the legitimate interest in running the application securely,
finding the cause of errors, and knowing how much it is used in order to develop it further.

### Backups

For `taskfest`, the database can be restored to any moment of the past 35 days; `taskfest-qa` is
backed up only now and then, by hand. When you delete your account, the deletion is also applied
to any backup restored afterwards, automatically, through the record described under *Your
rights*. The database the application used until November 2026 was deleted on 15 November 2026,
with everything that was stored in it.

### Profile pictures

Your browser loads your profile picture directly from Google. Only where the sign-in provides none,
which with Apple is always, does the application look for a picture at **Gravatar** (Automattic
Inc., USA); your browser then loads it from Gravatar, which thereby learns your IP address and a
hash of your email address.

### How the application uses Google user data

From Google the application receives only what is listed under *Signing in with Google*. It uses
it to sign you in, to keep your tasks yours, and to show you who you are signed in as; it shares
it with no one beyond the processors listed below, and stores and deletes it as this policy
describes. The application's use of information received from Google APIs adheres to the
[Google API Services User Data Policy](https://developers.google.com/terms/api-services-user-data-policy),
including the Limited Use requirements.

## Who else receives data

- **Amazon Web Services** (Amazon Web Services EMEA SARL, Luxembourg) hosts the application, in
  its Frankfurt region. Its content delivery network serves requests from locations worldwide.
- **Hetzner** (Hetzner Online GmbH, Gunzenhausen, Germany) hosts the monitoring server that
  receives the application log, in Nuremberg.
- **Google** (Google Ireland Ltd.) provides the sign-in with Google, keeps the list of invited
  testers for `taskfest-qa`, and delivers notifications to Android phones (Firebase Cloud
  Messaging).
- **Apple** (Apple Distribution International Ltd., Ireland) provides Sign in with Apple, and
  delivers notifications to iPhones (Apple Push Notification service).
- **Automattic** (Gravatar), as described above, only where the sign-in provides no picture.
- **GitHub** (GitHub Inc., USA) hosts this documentation site and receives the technical data of
  visits to it.

Apart from Hetzner, these companies, or their parent companies, are in the USA. Transfers rely on
the EU–US Data Privacy Framework, under which they are certified, or on the EU's standard
contractual clauses.

Nothing is sold, and nothing is used for advertising or for automated decisions about you.

## Your rights

You have the right to access the data held about you, to have it corrected or deleted, to
restrict its processing, to receive it in a machine-readable form, and to object to processing
based on legitimate interests (Art. 15–21 GDPR).

**To delete your account**, use *Account* → *Delete account* at the top of the board; in the app,
*Account* is your picture or initials there. After a confirmation, your account is deleted at once
with everything it holds: your email address, all your tasks, all your files and your phones'
registrations for notifications. The one exception is a
file that was still being uploaded at that moment: it can arrive after the deletion, and is then
deleted within seven days. You are then signed out.
Signing in again later starts a new, empty account -- and so does using a session you left open on
another device, which cannot be ended from here. You can also write to the contact address above.
On `taskfest-qa`, deleting your account does not take you off the list of testers: to be taken
off, write to the contact address above.

**If you delete your account while signed in with Apple**, Apple asks you to confirm the deletion:
in the app on Apple's own sheet, on the website on Apple's sign-in page. While you confirm on the
website, the application keeps which account is to be deleted and your Apple identifier; this
expires after ten minutes, and is removed from the database, usually within a few days. Once your
account is deleted, the application also ends its connection to your Apple Account at Apple, so that
TaskFest no longer appears among the apps using Sign in with Apple in your Apple Account's settings.
What Apple returns for this is used only for it and not kept. If you cancel Apple's confirmation, or
on the website confirm with another Apple Account, nothing is deleted. If the connection cannot be
ended, for example because Apple cannot be reached, or because you confirmed in the app with another
Apple Account, your account is deleted all the same, and you can remove TaskFest in those settings
yourself.

**What a deletion leaves behind:** a record that the account was deleted, so that the deletion
also applies to a database backup or snapshot restored later. The record holds a SHA-256 hash of
your email address and the time of the deletion, and nothing else; it is stored with the
attachments, in Amazon S3 in AWS's Frankfurt region. It does not contain your address, but it is
pseudonymous rather than anonymous: someone who already knows your address could compute the hash
and see that an account with it was deleted. It is deleted automatically once no backup or
snapshot of the database older than the deletion exists any more, since none could then bring the
account back. Legal basis: Art. 6(1)(c) GDPR in conjunction with
Art. 17 GDPR, the obligation to erase, which a restored backup would otherwise undo.

You also have the right to complain to a data protection supervisory authority (Art. 77 GDPR), for
example the one responsible for the operator:

Der Landesbeauftragte für den Datenschutz Niedersachsen<br>
Prinzenstraße 5<br>
30159 Hannover

## Changes

This policy is part of the project's documentation and is changed in the open, in the
repository. The date below is the date of the last change to its content.

Last changed: 14 December 2026
