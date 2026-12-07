/**
 * Every text the app shows, once per language (#203).
 *
 * English is the source and defines the shape; German must have exactly the same keys, which the
 * `Messages` type makes a compile error rather than a missing word at runtime. A text that depends
 * on a value is a function, so word order and grammar stay the language's own instead of being
 * glued together in a component.
 *
 * The English texts are the ones the app has always shown, word for word: the tests and the
 * browser suites address the UI by them.
 */
import type { AttachmentRefusal, ContractDetail, ContractSubject, RequestErrorKey, TaskImportance } from '../api'
import type { DueBucket } from '../dates'
import type { Language } from './language'

export const en = {
  app: {
    signOut: 'Sign out',
  },
  /** A board section's title, by the bucket it holds; typed by `DueBucket`, so none is missing. */
  sections: {
    overdue: 'Overdue',
    today: 'Today',
    tomorrow: 'Tomorrow',
    thisWeek: 'This week',
    later: 'Later',
  } as Record<DueBucket, string>,
  /** What the board's colours mean, explained on first use (#335). */
  legend: {
    label: 'What the colours mean',
    overdue: 'A date in red is overdue.',
    dismiss: 'Got it',
    /** The legend's dots read aloud, in the app, whose dots say nothing to a screen reader; `overdue` follows on its own. */
    spoken: (importance: string, levels: string[]) => `${importance}: ${levels.join(', ')}.`,
  },
  board: {
    loading: 'Loading tasks…',
    empty: 'Nothing here yet. Add your first task.',
    sessionExpired: 'Your session has expired. Sign in again to carry on.',
    /** The mobile app's: shorter, with its add button right below. */
    emptyShort: 'Nothing here yet.',
    /** The mobile app's button after a failure. */
    retry: 'Try again',
    /** The mobile app's, in place of a board it could not draw (#687). */
    drawFailed: 'Your tasks could not be shown. Nothing saved is lost.',
  },
  /** The mobile app's board kept on the phone (#272): shown without a connection, never changed. */
  offline: {
    note: (when: string) => `No connection. These are your tasks as of ${when}, and they may not be current.`,
    readOnly: 'Nothing can be changed without a connection. Try again once you are online.',
    wait: 'Just a moment: your tasks are being loaded.',
  },
  /**
   * The mobile app's reminders: the 08:00 summary (#273) and the one at a task's time (#478), the
   * offer to turn them on with the line explaining it (#336) -- which covers the pushes too (#277),
   * as iOS and Android have one notification permission per app -- the one to bring them on time
   * on Android (#665), and the names Android shows for the reminders and the pushes in its settings.
   */
  reminders: {
    dueToday: (count: number) => (count === 1 ? '1 task due today' : `${count} tasks due today`),
    /**
     * At a task's due time (#478): how many tasks are due at a time, the phone's, and not which,
     * as on the lock screen the summary above says only how many.
     */
    dueAt: (count: number, time: string) =>
      count === 1 ? `A task is due at ${time}` : `${count} tasks are due at ${time}`,
    offer: 'Get notified about due and changed tasks?',
    /**
     * Under the offer, so the phone's own question that may follow Turn on is expected (#336). "If":
     * Android 12 and older never ask; and the app is not named, since the phone names the variant.
     * A reminder says how many, a push which task (#277).
     */
    explain:
      "At 08:00 on days tasks are due, and at a task's time if it has one: how many, not which. And when a task changes on another of your devices: which one. If your phone asks next, allow it.",
    turnOn: 'Turn on',
    notNow: 'Not now',
    /**
     * On Android 14 and later, once they are on and exact alarms are not (#665): why the system's
     * setting opens next, with Not now beside it. The app is not named, as above.
     */
    late: 'Reminders may come late',
    lateExplain:
      'Without the permission to set alarms and reminders, Android may bring them up to an hour late, and later while the phone lies unused. Allow it in the setting that opens next.',
    openSettings: 'Open settings',
    channel: 'Due tasks',
    /** Android's channel for the pushes (#277), beside the reminders' own. */
    changesChannel: 'Changed tasks',
  },
  /** The mobile app's, when the backend no longer serves its release (#268). */
  update: {
    required: 'This version of the app is too old for TaskFest. Update it to carry on.',
  },
  /** What the banner says when a failure says nothing for itself, by what was being done. */
  failures: {
    loading: 'Unexpected error while loading data.',
    updating: 'Unexpected error while updating data.',
    deleting: 'Unexpected error while deleting data.',
    restoring: 'Unexpected error while restoring data.',
    saving: 'Unexpected error while saving data.',
  },
  /** The failures `api.ts` names by key (`RequestError`), typed by its keys. */
  errors: {
    loadTasks: 'Unable to load tasks from the backend.',
    createTask: 'Unable to create task.',
    updateTask: 'Unable to update task.',
    deleteTask: 'Unable to delete task.',
    unaddressable: 'That task could not be addressed.',
    uploadAttachment: 'Unable to upload the file.',
    openAttachment: 'Unable to open the file.',
    /** The mobile app's, when the browser would not open a link on a task (#414). */
    openLink: 'Unable to open the link.',
    removeAttachment: 'Unable to remove the file.',
    deleteAccount: 'Unable to delete your account.',
  } as Record<RequestErrorKey, string>,
  /** An answer that broke the API contract (`ContractBreachError`): which one, and how. */
  contract: {
    message: (subject: string, detail?: string) =>
      `The backend sent ${subject} that does not match its own API contract` + (detail ? `: ${detail}.` : '.'),
    subjects: {
      task: 'a task',
      taskList: 'a task list',
      signedInUser: 'a signed-in user',
      signInOptions: 'the sign-in options',
      attachment: 'an attachment',
      attachmentLink: 'a link to a file',
    } as Record<ContractSubject, string>,
    details: {
      idNotInteger: 'its id is not an exact integer',
      notArray: 'it is not an array',
    } as Record<ContractDetail, string>,
  },
  addRow: {
    open: 'Add a task',
    description: 'What needs doing',
    placeholder: 'What needs doing?',
    shortcuts: 'Due date shortcuts',
    cancel: 'Cancel',
    add: 'Add',
    adding: 'Adding…',
  },
  editor: {
    label: (description: string) => `Edit "${description}"`,
    /** A row with a due time, read aloud (#475): the app's, whose row button hides its text. */
    labelWithTime: (description: string, time: string) => `Edit "${description}", due ${time}`,
    description: 'Description',
    cancel: 'Cancel',
    save: 'Save',
    saving: 'Saving…',
  },
  dueDate: {
    label: 'Due date',
    calendar: 'Choose the due date from a calendar',
    /** The mobile app's chip that opens the platform's calendar. */
    other: 'Other date',
    loadingCalendar: 'Loading calendar…',
    /** How a desktop's date field is written (#588), its placeholder. */
    format: 'dd/mm/yyyy',
    invalid: (example: string) => `Enter a date such as ${example}.`,
    tooEarly: 'Pick today or a later date.',
  },
  /** A task's optional due time and the switch tying it to a zone (#476). */
  dueTime: {
    label: 'Time',
    tied: 'Tied to a time zone',
    /** The desktop's button beside the time, opening a list of times (#588). */
    list: 'Choose the time from a list',
    zone: 'Time zone',
    /** The app's (#477): the chip that opens the platform's time picker, and the one that clears the time. */
    add: 'Add a time',
    none: 'No time',
    /** The app's zone picker: the field that narrows its list. */
    search: 'Search time zones',
  },
  importance: {
    label: 'Importance',
    levels: { LOW: 'Low', MEDIUM: 'Medium', HIGH: 'High' } as Record<TaskImportance, string>,
  },
  row: {
    markDone: (description: string) => `Mark "${description}" as done`,
    actions: (description: string) => `Actions for "${description}"`,
    edit: 'Edit',
    /** The week view's way to a task's popup from its menu (#728). */
    details: 'Details',
    delete: 'Delete',
    /** The mobile app's, for an importance or state newer than the app (#268). */
    unknown: 'Unknown',
    /** The mobile app's, on a task with such a value: saving it would overwrite what it cannot show. */
    updateToChange: 'Update the app to change this task.',
  },
  /** The mobile app's editor, which sets the state directly (#271). */
  taskState: {
    label: 'State',
    todo: 'Not started',
    done: 'Done',
  },
  /** Deleting one's own account (#213): its button in the account dialog, its confirmation, and the note after. */
  account: {
    delete: 'Delete account',
    title: 'Delete your account?',
    body: 'Every task and every file you have here is deleted, for good. This cannot be undone.',
    typeEmail: 'Type your email address to confirm',
    keep: 'Keep my account',
    confirm: 'Delete my account',
    deleting: 'Deleting…',
    deleted: 'Your account has been deleted. Signing in again starts a new, empty one.',
    /**
     * The account dialog on the website (#385) and the app's account sheet (#275): its button and
     * title, who is signed in, and, in the app, closing it.
     */
    open: 'Account',
    signedInAs: (email: string) => `Signed in as ${email}`,
    done: 'Done',
  },
  /** Files on a task (#204): in the editor, attaching; on the row, opening and removing. */
  attachments: {
    title: 'Attachments',
    drop: 'Drop a PDF or image here, or',
    choose: 'choose a file',
    limits: (megabytes: number, perTask: number, perUser: number) =>
      `PDF or image, up to ${megabytes} MB · ${perTask} per task, ${perUser} in all`,
    full: (perTask: number) => `This task holds the most attachments it can (${perTask}).`,
    uploading: (fileName: string) => `Uploading ${fileName}`,
    open: (fileName: string) => `Open ${fileName}`,
    remove: (fileName: string) => `Remove ${fileName}`,
    /** Closing a file's large preview (#586), and the mobile app's image viewer (#274). */
    close: 'Close',
    /** Saving the original of a previewed file (#586). */
    download: 'Download',
    downloadFailed: (fileName: string) => `${fileName} could not be downloaded. Try again.`,
    /** A PDF the browser cannot show inside the page, opened in a tab of its own (#586). */
    openInNewTab: 'Open in a new tab',
    /** The mobile app's ways to attach a file (#274). */
    takePhoto: 'Take a photo',
    choosePhoto: 'Choose a photo',
    chooseFile: 'Choose a file',
    /** The mobile app's, when it may not use the camera (#274). */
    cameraRefused: "TaskFest may not use the camera. Allow it in the phone's settings.",
    /** The mobile app's, how far an upload has got (#274). */
    progress: (percent: number) => `${percent}%`,
    uploadFailed: (fileName: string) => `${fileName} could not be uploaded. Try again.`,
    /** The mobile app's, of a link a share brought that could not be added to its task (#414). */
    linkFailed: (title: string) => `${title} could not be attached. Try again.`,
    /** The mobile app's, of a file shared into it that it could not read (#355). */
    unreadable: (fileName: string) => `${fileName} could not be read.`,
    /** Why a file was refused, by the backend's reason; typed by it, so none is missing. */
    refusals: {
      UNSUPPORTED_TYPE: (fileName: string) => `${fileName} is neither a PDF nor an image.`,
      EMPTY: (fileName: string) => `${fileName} is empty.`,
      TOO_LARGE: (fileName: string) => `${fileName} is larger than the limit.`,
      TASK_FULL: (fileName: string) => `${fileName} was not attached: this task already holds as many attachments as it can.`,
      USER_FULL: (fileName: string) => `${fileName} was not attached: you already have as many attachments as you can. Remove one first.`,
      MISMATCH: (fileName: string) => `${fileName} did not arrive as sent and was discarded. Try again.`,
    } as Record<AttachmentRefusal, (fileName: string) => string>,
  },
  completed: {
    title: (count: number) => `Completed (${count})`,
    clear: 'Clear completed',
    note: 'Deleted automatically a week after they were completed.',
  },
  /** The board's two views, and the switch between them (#728). */
  views: {
    label: 'View',
    list: 'List',
    week: 'Week',
  },
  /** The week view (#728): the week's heading and arrows, its day columns, its panels and menu. */
  week: {
    number: (week: number) => `Week ${week}`,
    previous: 'Previous week',
    next: 'Next week',
    /** A day column's heading: its short weekday, with "Today" or "Tomorrow" where it is one. */
    dayName: (weekday: string, relative: string | null) => (relative ? `${weekday} · ${relative}` : weekday),
    free: 'Free',
    open: (count: number) => `${count} open`,
    count: (count: number) => (count === 1 ? '1 task' : `${count} tasks`),
    nothingDue: 'Nothing due.',
    completed: 'Completed',
    noneCompleted: 'No completed tasks.',
    closeCompleted: 'Close completed tasks',
    nothingLater: 'Nothing else due.',
    menu: 'Board menu',
    hideCompleted: (count: number) => `Hide completed tasks (${count})`,
    showCompleted: (count: number) => `Show completed tasks (${count})`,
  },
  /** The week view's popup for one task (#728): what it is, when it is due, and what to do with it. */
  popup: {
    open: 'Open',
    overdue: 'Open · overdue',
    completed: 'Completed',
    due: 'Due',
    files: 'Files',
    complete: 'Complete',
    reopen: 'Reopen',
    close: 'Close',
  },
  undo: {
    deleted: (count: number) => (count === 1 ? 'Task deleted' : `${count} tasks deleted`),
    undo: 'Undo',
    dismiss: 'Dismiss',
    /** An undo that re-created an overdue task but could not date it back (#426). */
    notDatedBack: 'Task restored, but due today: its own date could not be set back.',
  },
  /** The words a due date is described with: `dates.ts`. */
  dates: {
    today: 'Today',
    tomorrow: 'Tomorrow',
    yesterday: 'Yesterday',
    daysAgo: (days: number) => `${days} days ago`,
    inWeeks: (weeks: number) => (weeks === 1 ? 'In 1 week' : `In ${weeks} weeks`),
    /** "Today" or "Tomorrow" with the day it is (#337): the app's row, and its heading read aloud. */
    withWeekday: (when: string, weekday: string) => `${when} · ${weekday}`,
    /**
     * A due time tied to a time zone that falls at another time here (#475): "10:00, 04:00 here".
     * The zone is named before it, by the row (#523).
     */
    elsewhere: (there: string, here: string) => `${there}, ${here} here`,
    /** A zoned task's zone, before its date or time on the row (#523): "Berlin:". */
    inZone: (zone: string) => `${zone}:`,
  },
  signedOut: {
    tagline: 'Your own list, private to whoever signs in.',
    notConfigured: 'Sign-in is not configured for this deployment.',
    signInWith: (provider: string) => `Sign in with ${provider}`,
    /** Google's official button's words: Google's English in either language (D3 on #203). */
    google: 'Sign in with Google',
    /**
     * What Apple's generated button says in English, its image's alt (#281). The words are drawn
     * into the image (`assets/apple-sign-in-*`): changing them means fetching the images again.
     */
    apple: 'Sign in with Apple',
    /** The mobile app's, when its sign-in in the browser did not complete. */
    failed: 'Signing in did not work. Try again.',
    /**
     * Beside Apple's button (Q6 on #264, #281): Hide My Email gives a relay address, and the email
     * is the identity, so it is an account of its own.
     */
    appleHiddenEmail:
      'If you choose Hide My Email, Apple gives TaskFest a different address: that is an account of its own, separate from one with Google.',
  },
  paused: {
    message: (environment: string | null) =>
      environment ? `Environment ${environment} is paused at the moment.` : 'This environment is paused at the moment.',
    panda: 'A cartoon panda chewing on bamboo',
  },
  footer: {
    about: 'About ↗',
    imprint: 'Imprint',
    privacy: 'Privacy',
    contact: 'Contact:',
    version: (version: string) => `Version ${version}`,
    developmentBuild: 'Development build',
    /** The mobile app's link to the terms of service (#275). */
    terms: 'Terms',
  },
}

/** The shape every language's catalogue has: English's. */
export type Messages = typeof en

export const de: Messages = {
  app: {
    signOut: 'Abmelden',
  },
  sections: {
    overdue: 'Überfällig',
    today: 'Heute',
    tomorrow: 'Morgen',
    thisWeek: 'Diese Woche',
    later: 'Später',
  },
  legend: {
    label: 'Was die Farben bedeuten',
    overdue: 'Ein Datum in Rot ist überfällig.',
    dismiss: 'Verstanden',
    spoken: (importance: string, levels: string[]) => `${importance}: ${levels.join(', ')}.`,
  },
  board: {
    loading: 'Aufgaben werden geladen …',
    empty: 'Noch nichts hier. Leg deine erste Aufgabe an.',
    sessionExpired: 'Deine Sitzung ist abgelaufen. Melde dich wieder an, um weiterzumachen.',
    emptyShort: 'Noch nichts hier.',
    retry: 'Noch einmal versuchen',
    drawFailed: 'Deine Aufgaben konnten nicht angezeigt werden. Gespeichertes geht dabei nicht verloren.',
  },
  offline: {
    note: (when: string) => `Keine Verbindung. Das sind deine Aufgaben, Stand ${when}; sie sind vielleicht nicht mehr aktuell.`,
    readOnly: 'Ohne Verbindung lässt sich nichts ändern. Versuch es wieder, sobald du online bist.',
    wait: 'Einen Moment: deine Aufgaben werden geladen.',
  },
  reminders: {
    dueToday: (count: number) => (count === 1 ? '1 Aufgabe heute fällig' : `${count} Aufgaben heute fällig`),
    dueAt: (count: number, time: string) =>
      count === 1 ? `Eine Aufgabe ist um ${time} fällig` : `${count} Aufgaben sind um ${time} fällig`,
    offer: 'Benachrichtigungen zu fälligen und geänderten Aufgaben?',
    explain:
      'Um 8:00 an Tagen, an denen Aufgaben fällig sind, und zur Uhrzeit einer Aufgabe, wenn sie eine hat: wie viele, nicht welche. Und wenn sich eine Aufgabe auf einem anderen deiner Geräte ändert: welche. Fragt dein Telefon gleich danach, erlaube es.',
    turnOn: 'Einschalten',
    notNow: 'Nicht jetzt',
    late: 'Erinnerungen kommen vielleicht zu spät',
    lateExplain:
      'Ohne die Erlaubnis, Wecker und Erinnerungen zu stellen, kann Android sie bis zu einer Stunde später bringen, und noch später, wenn das Telefon unbenutzt liegt. Erlaube es in der Einstellung, die sich gleich öffnet.',
    openSettings: 'Einstellungen öffnen',
    channel: 'Fällige Aufgaben',
    changesChannel: 'Geänderte Aufgaben',
  },
  update: {
    required: 'Diese Version der App ist zu alt für TaskFest. Aktualisiere sie, um weiterzumachen.',
  },
  failures: {
    loading: 'Unerwarteter Fehler beim Laden der Daten.',
    updating: 'Unerwarteter Fehler beim Aktualisieren der Daten.',
    deleting: 'Unerwarteter Fehler beim Löschen der Daten.',
    restoring: 'Unerwarteter Fehler beim Wiederherstellen der Daten.',
    saving: 'Unerwarteter Fehler beim Speichern der Daten.',
  },
  errors: {
    loadTasks: 'Die Aufgaben konnten nicht vom Backend geladen werden.',
    createTask: 'Die Aufgabe konnte nicht angelegt werden.',
    updateTask: 'Die Aufgabe konnte nicht geändert werden.',
    deleteTask: 'Die Aufgabe konnte nicht gelöscht werden.',
    unaddressable: 'Diese Aufgabe lässt sich nicht ansprechen.',
    uploadAttachment: 'Die Datei konnte nicht hochgeladen werden.',
    openAttachment: 'Die Datei konnte nicht geöffnet werden.',
    openLink: 'Der Link konnte nicht geöffnet werden.',
    removeAttachment: 'Die Datei konnte nicht entfernt werden.',
    deleteAccount: 'Dein Konto konnte nicht gelöscht werden.',
  },
  contract: {
    message: (subject: string, detail?: string) =>
      `Die Antwort des Backends (${subject}) passt nicht zu seinem eigenen API-Vertrag` + (detail ? `: ${detail}.` : '.'),
    subjects: {
      task: 'eine Aufgabe',
      taskList: 'eine Aufgabenliste',
      signedInUser: 'die angemeldete Person',
      signInOptions: 'die Anmeldeoptionen',
      attachment: 'ein Anhang',
      attachmentLink: 'ein Link zu einer Datei',
    },
    details: {
      idNotInteger: 'ihre ID ist keine exakte Ganzzahl',
      notArray: 'sie ist keine Liste',
    },
  },
  addRow: {
    open: 'Aufgabe hinzufügen',
    description: 'Was ist zu tun',
    placeholder: 'Was ist zu tun?',
    shortcuts: 'Fälligkeit schnell wählen',
    cancel: 'Abbrechen',
    add: 'Hinzufügen',
    adding: 'Wird hinzugefügt …',
  },
  editor: {
    label: (description: string) => `„${description}“ bearbeiten`,
    labelWithTime: (description: string, time: string) => `„${description}“ bearbeiten, fällig ${time}`,
    description: 'Beschreibung',
    cancel: 'Abbrechen',
    save: 'Speichern',
    saving: 'Wird gespeichert …',
  },
  dueDate: {
    label: 'Fällig am',
    calendar: 'Fälligkeitsdatum im Kalender wählen',
    other: 'Anderes Datum',
    loadingCalendar: 'Kalender wird geladen …',
    format: 'TT.MM.JJJJ',
    invalid: (example: string) => `Gib ein Datum wie ${example} ein.`,
    tooEarly: 'Wähl heute oder ein späteres Datum.',
  },
  dueTime: {
    label: 'Uhrzeit',
    tied: 'An eine Zeitzone gebunden',
    list: 'Uhrzeit aus einer Liste wählen',
    zone: 'Zeitzone',
    add: 'Uhrzeit wählen',
    none: 'Keine Uhrzeit',
    search: 'Zeitzonen durchsuchen',
  },
  importance: {
    label: 'Wichtigkeit',
    levels: { LOW: 'Niedrig', MEDIUM: 'Mittel', HIGH: 'Hoch' },
  },
  row: {
    markDone: (description: string) => `„${description}“ als erledigt markieren`,
    actions: (description: string) => `Aktionen für „${description}“`,
    edit: 'Bearbeiten',
    details: 'Details',
    delete: 'Löschen',
    unknown: 'Unbekannt',
    updateToChange: 'Aktualisiere die App, um diese Aufgabe zu ändern.',
  },
  taskState: {
    label: 'Status',
    todo: 'Nicht begonnen',
    done: 'Erledigt',
  },
  account: {
    delete: 'Konto löschen',
    title: 'Dein Konto löschen?',
    body: 'Alle Aufgaben und alle Dateien, die du hier hast, werden endgültig gelöscht. Das lässt sich nicht rückgängig machen.',
    typeEmail: 'Zur Bestätigung deine E-Mail-Adresse eingeben',
    keep: 'Konto behalten',
    confirm: 'Mein Konto löschen',
    deleting: 'Wird gelöscht …',
    deleted: 'Dein Konto wurde gelöscht. Wenn du dich wieder anmeldest, beginnt ein neues, leeres Konto.',
    open: 'Konto',
    signedInAs: (email: string) => `Angemeldet als ${email}`,
    done: 'Fertig',
  },
  attachments: {
    title: 'Anhänge',
    drop: 'PDF oder Bild hierher ziehen oder',
    choose: 'Datei auswählen',
    limits: (megabytes: number, perTask: number, perUser: number) =>
      `PDF oder Bild, bis ${megabytes} MB · ${perTask} pro Aufgabe, ${perUser} insgesamt`,
    full: (perTask: number) => `Diese Aufgabe hat schon so viele Anhänge, wie sie haben kann (${perTask}).`,
    uploading: (fileName: string) => `${fileName} wird hochgeladen`,
    open: (fileName: string) => `${fileName} öffnen`,
    remove: (fileName: string) => `${fileName} entfernen`,
    close: 'Schließen',
    download: 'Herunterladen',
    downloadFailed: (fileName: string) => `${fileName} konnte nicht heruntergeladen werden. Versuch es noch einmal.`,
    openInNewTab: 'In neuem Tab öffnen',
    takePhoto: 'Foto aufnehmen',
    choosePhoto: 'Foto auswählen',
    chooseFile: 'Datei auswählen',
    cameraRefused: 'TaskFest darf die Kamera nicht verwenden. Erlaube es in den Einstellungen des Telefons.',
    progress: (percent: number) => `${percent} %`,
    uploadFailed: (fileName: string) => `${fileName} konnte nicht hochgeladen werden. Versuch es noch einmal.`,
    linkFailed: (title: string) => `${title} konnte nicht angehängt werden. Versuch es noch einmal.`,
    unreadable: (fileName: string) => `${fileName} konnte nicht gelesen werden.`,
    refusals: {
      UNSUPPORTED_TYPE: (fileName: string) => `${fileName} ist weder ein PDF noch ein Bild.`,
      EMPTY: (fileName: string) => `${fileName} ist leer.`,
      TOO_LARGE: (fileName: string) => `${fileName} ist größer als erlaubt.`,
      TASK_FULL: (fileName: string) => `${fileName} wurde nicht angehängt: Diese Aufgabe hat schon so viele Anhänge, wie sie haben kann.`,
      USER_FULL: (fileName: string) =>
        `${fileName} wurde nicht angehängt: Du hast schon so viele Anhänge, wie du haben kannst. Entferne zuerst einen.`,
      MISMATCH: (fileName: string) =>
        `${fileName} ist nicht so angekommen, wie es gesendet wurde, und wurde verworfen. Versuch es noch einmal.`,
    },
  },
  completed: {
    title: (count: number) => `Erledigt (${count})`,
    clear: 'Erledigte entfernen',
    note: 'Erledigte Aufgaben werden eine Woche nach dem Erledigen automatisch gelöscht.',
  },
  views: {
    label: 'Ansicht',
    list: 'Liste',
    week: 'Woche',
  },
  week: {
    number: (week: number) => `KW ${week}`,
    previous: 'Vorige Woche',
    next: 'Nächste Woche',
    dayName: (weekday: string, relative: string | null) => (relative ? `${weekday} · ${relative}` : weekday),
    free: 'Frei',
    open: (count: number) => `${count} offen`,
    count: (count: number) => (count === 1 ? '1 Aufgabe' : `${count} Aufgaben`),
    nothingDue: 'Nichts fällig.',
    completed: 'Erledigt',
    noneCompleted: 'Keine erledigten Aufgaben.',
    closeCompleted: 'Erledigte schließen',
    nothingLater: 'Sonst ist nichts fällig.',
    menu: 'Menü der Übersicht',
    hideCompleted: (count: number) => `Erledigte ausblenden (${count})`,
    showCompleted: (count: number) => `Erledigte einblenden (${count})`,
  },
  popup: {
    open: 'Offen',
    overdue: 'Offen · überfällig',
    completed: 'Erledigt',
    due: 'Fällig',
    files: 'Dateien',
    complete: 'Erledigen',
    reopen: 'Wieder öffnen',
    close: 'Schließen',
  },
  undo: {
    deleted: (count: number) => (count === 1 ? 'Aufgabe gelöscht' : `${count} Aufgaben gelöscht`),
    undo: 'Rückgängig',
    dismiss: 'Schließen',
    notDatedBack: 'Aufgabe wiederhergestellt, aber heute fällig: ihr eigenes Datum ließ sich nicht zurücksetzen.',
  },
  dates: {
    today: 'Heute',
    tomorrow: 'Morgen',
    yesterday: 'Gestern',
    daysAgo: (days: number) => `vor ${days} Tagen`,
    inWeeks: (weeks: number) => (weeks === 1 ? 'In 1 Woche' : `In ${weeks} Wochen`),
    withWeekday: (when: string, weekday: string) => `${when} · ${weekday}`,
    elsewhere: (there: string, here: string) => `${there}, hier ${here}`,
    inZone: (zone: string) => `${zone}:`,
  },
  signedOut: {
    tagline: 'Deine eigene Liste – privat für alle, die sich anmelden.',
    notConfigured: 'Für diese Installation ist keine Anmeldung eingerichtet.',
    signInWith: (provider: string) => `Mit ${provider} anmelden`,
    google: 'Sign in with Google',
    /** What Apple's generated button says in German: unlike Google's, it comes in the page's language. */
    apple: 'Mit Apple anmelden',
    failed: 'Die Anmeldung hat nicht geklappt. Versuch es noch einmal.',
    appleHiddenEmail:
      'Wenn du „E-Mail-Adresse verbergen“ wählst, gibt Apple TaskFest eine andere Adresse: Das ist ein eigenes Konto, getrennt von einem mit Google.',
  },
  paused: {
    message: (environment: string | null) =>
      environment ? `Die Umgebung ${environment} ist gerade pausiert.` : 'Diese Umgebung ist gerade pausiert.',
    panda: 'Ein Comic-Panda, der an Bambus kaut',
  },
  footer: {
    about: 'Über das Projekt ↗',
    imprint: 'Impressum',
    privacy: 'Datenschutz',
    contact: 'Kontakt:',
    version: (version: string) => `Version ${version}`,
    developmentBuild: 'Entwicklungs-Build',
    terms: 'Nutzungsbedingungen',
  },
}

/** Every language's catalogue. */
export const catalogues: Record<Language, Messages> = { en, de }
