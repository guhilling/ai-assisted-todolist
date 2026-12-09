import { Fragment, useEffect, useState, type ReactNode } from 'react'
import { Image, Pressable, ScrollView, Text, useColorScheme, View } from 'react-native'
import type { BoardTask } from './api'
import { FileStrip, type FileLinkSource } from './Attachments'
import { boardOf, isChangeable } from './board'
import type { Styles } from './styles'
import { bucketOf, describeDueDate, describeDueTime, dueZone, importanceByRank, localeOf, initialsFor, sectionWeekday, weekdayBeside, type Attachment, type CurrentUser, type Language, type Messages } from './web'
import { AboutLink } from './LegalLinks'

/**
 * The logo's panda, alone on nothing, from doc/images/generate.py by assets/render-icons.sh; on the
 * dark theme in a white ring, where its black ear and outline would vanish.
 */
const avatarPanda = { light: require('../assets/avatar-panda.png'), dark: require('../assets/avatar-panda-dark.png') }

/** How long the offer to undo a delete stands: the website's eight seconds. */
const UNDO_FOR_MS = 8000

/**
 * The board (#267, #271): the website's sections and order, a tick to complete or reopen a task, a
 * tap on it to edit it, and the add button, the offer to undo a delete and any failure below. The
 * account sheet opens from the head of it (#275), and the documentation beside it (#384). The board kept on the phone is shown the same way,
 * with a note above it while it waits for, or could not get, the current one (#272). The offer to
 * turn the due-day reminders on stands above the board until it is answered (#273), and so, once
 * they are on, does the one to bring them on time on Android (#665).
 *
 * A task holding an importance or state a newer backend added is shown but not offered for any
 * change: the backend replaces a whole task, so saving it would overwrite the value the app does
 * not know with its stand-in.
 */
export function BoardScreen({
  tasks,
  today,
  language,
  messages,
  styles,
  failure,
  deleted,
  busy,
  onAdd,
  onOpen,
  onToggle,
  onClearCompleted,
  onUndo,
  onDismissUndo,
  onAccount,
  who,
  kept,
  onRetry,
  files,
  offer,
  late,
  legend,
}: {
  tasks: BoardTask[]
  today: string
  language: Language
  messages: Messages
  styles: Styles
  /** What went wrong with the last change, in the user's language. */
  failure?: string
  /** How many tasks were just deleted and can still be put back; a new key for each delete. */
  deleted?: { count: number; key: number }
  /** The tasks with a change on its way, which wait for it before they take another. */
  busy: ReadonlySet<number>
  onAdd: () => void
  onOpen: (task: BoardTask) => void
  onToggle: (task: BoardTask) => void
  onClearCompleted: () => void
  onUndo: () => void
  /** Must keep its identity across renders, or the undo's countdown starts over with each. */
  onDismissUndo: () => void
  onAccount: () => void
  /** Whoever is signed in, for the avatar: their email, and the name and picture the backend has. */
  who: CurrentUser
  /**
   * Set while the board shown is the one kept on the phone (#272): still `loading` the current
   * one, or `failed` to, with when the kept one is from.
   */
  kept?: { failed: false } | { failed: true; since: string }
  /** Loads the board again, after a failed load. */
  onRetry: () => void
  /** A task's files on its row (#274): their links, and opening one. */
  files?: { link: FileLinkSource; onOpen: (task: BoardTask, attachment: Attachment) => void }
  /** The offer to turn the due-day reminders on (#273), while it stands. */
  offer?: { onTurnOn: () => void; onNotNow: () => void }
  /** The offer to bring them on time on Android, with exact alarms (#665), while it stands. */
  late?: { onOpenSettings: () => void; onNotNow: () => void }
  /** What the colours mean (#335), until dismissed: shown above a board with open tasks. */
  legend?: { onDismiss: () => void }
}) {
  const board = boardOf(tasks, today)
  /** How much of the board's end the offer to undo covers while it stands. */
  const [undoRoom, setUndoRoom] = useState(0)
  const [completedOpen, setCompletedOpen] = useState(false)
  const clearable = board.completed.some(isChangeable)

  const locale = localeOf(language)

  const row = (task: BoardTask, sayWhen: boolean) => {
    const changeable = isChangeable(task)
    const done = task.state === 'DONE'
    const time = describeDueTime(task, messages.dates, locale)
    const zone = dueZone(task, messages.dates)
    const dueTime = time && zone ? `${zone} ${time}` : time
    // A zoned task's zone (#523), in green, leads what the row says of when: its date, or its time
    // where the heading says the date.
    const zoneLabel = zone ? <Text style={styles.zone}>{`${zone} `}</Text> : null
    const overdue = !done && bucketOf(task.dueDate, today) === 'overdue'
    // The meta line under the description, after the importance dot (#731), as the website's: the
    // date and its weekday where the heading does not say them, the time, and a state a newer
    // backend added (#268), kept open and said to be unknown.
    const items: { key: string; item: ReactNode }[] = []
    if (sayWhen) {
      items.push({
        key: 'date',
        item: (
          <Text style={[styles.metaText, overdue && styles.overdueDate]}>
            {zoneLabel}
            {describeDueDate(task.dueDate, today, messages.dates, locale)}
          </Text>
        ),
      })
      const weekday = weekdayBeside(task.dueDate, today, locale)
      if (weekday) items.push({ key: 'weekday', item: <Text style={styles.metaText}>{weekday}</Text> })
    }
    if (time) {
      items.push({
        key: 'time',
        item: (
          <Text style={[styles.metaText, styles.time]}>
            {sayWhen ? null : zoneLabel}
            {time}
          </Text>
        ),
      })
    }
    if (task.unknown?.includes('state')) {
      items.push({ key: 'state', item: <Text style={styles.metaText}>{messages.row.unknown}</Text> })
    }
    return (
      // The files stand below the row's button, not inside it: a button's contents are one element
      // to a screen reader, and each file must be reachable on its own.
      <View key={task.id} testID={`task-${task.id}`} style={styles.rowWithFiles}>
        <View style={styles.taskRow}>
          {changeable ? (
            <Pressable
              accessibilityRole="checkbox"
              accessibilityLabel={messages.row.markDone(task.description)}
              accessibilityState={{ checked: done, disabled: busy.has(task.id) }}
              disabled={busy.has(task.id)}
              hitSlop={8}
              style={[styles.check, done && styles.checked]}
              onPress={() => onToggle(task)}
            >
              {done ? <View testID="tick" style={styles.tick} /> : null}
            </Pressable>
          ) : (
            // No box for a task the app cannot change (#268), but its room, so that its
            // description and files line up with the rows around it.
            <View style={styles.checkRoom} />
          )}
          <Pressable
            accessibilityRole={changeable ? 'button' : undefined}
            accessibilityLabel={
              changeable
                ? dueTime
                  ? messages.editor.labelWithTime(task.description, dueTime)
                  : messages.editor.label(task.description)
                : undefined
            }
            disabled={!changeable}
            style={styles.rowBody}
            onPress={() => onOpen(task)}
          >
            <Text style={[styles.taskDescription, done && styles.done]}>{task.description}</Text>
            <View style={styles.meta}>
              {task.unknown?.includes('importance') ? (
                // An importance a newer backend added (#268): marked, not guessed.
                <View accessibilityLabel={messages.row.unknown} style={[styles.dot, styles.unknownDot]} />
              ) : (
                <View style={[styles.dot, styles[`importance${task.importance}`]]} />
              )}
              {items.map(({ key, item }, index) =>
                index === 0 ? (
                  <Fragment key={key}>{item}</Fragment>
                ) : (
                  // The "·" before an item wraps with it, as the website's ::before does, and is
                  // not read aloud.
                  <View key={key} style={styles.metaItem}>
                    <Text aria-hidden style={styles.metaText}>
                      ·
                    </Text>
                    {item}
                  </View>
                ),
              )}
            </View>
            {changeable ? null : <Text style={styles.metaText}>{messages.row.updateToChange}</Text>}
          </Pressable>
        </View>
        {files ? (
          <FileStrip
            task={task}
            link={files.link}
            messages={messages}
            styles={styles}
            onOpen={(attachment) => files.onOpen(task, attachment)}
          />
        ) : null}
      </View>
    )
  }

  return (
    <View style={styles.board}>
      {/* The website's band of the logo's green along the top, and its head (#731): the name in the
          accent colour, and the avatar of whoever is signed in, which opens the account. */}
      <View style={styles.brandBand} />
      <View style={styles.boardHead}>
        <Text accessibilityRole="header" style={styles.appTitle}>
          TaskFest
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={messages.account.open}
          hitSlop={8}
          style={({ pressed }) => pressed && styles.pressed}
          onPress={onAccount}
        >
          <Avatar who={who} styles={styles} />
        </Pressable>
      </View>
      {/* The board, and the offer to undo floating over its end: inside the area it floats in, where
          Android delivers its taps, which it does not to a view drawn outside its parent. */}
      <View style={styles.board}>
        <ScrollView
          testID="board"
          style={styles.board}
          // Room at the end while the offer stands, so the last rows can be scrolled from under it.
          contentContainerStyle={[styles.boardContent, deleted ? { paddingBottom: styles.boardContent.paddingVertical + undoRoom } : null]}
        >
          {kept?.failed ? (
            <View accessibilityRole="alert" style={styles.offline}>
              <Text style={styles.description}>{messages.offline.note(kept.since)}</Text>
              <Pressable accessibilityRole="button" style={styles.quietButton} onPress={onRetry}>
                <Text style={styles.quietButtonText}>{messages.board.retry}</Text>
              </Pressable>
            </View>
          ) : kept ? (
            <Text style={styles.muted}>{messages.board.loading}</Text>
          ) : null}
          {offer ? (
            // What comes, and that the phone asks next: its question alone did not say why (#336).
            <Offer
              title={messages.reminders.offer}
              explain={messages.reminders.explain}
              yes={messages.reminders.turnOn}
              onYes={offer.onTurnOn}
              onNotNow={offer.onNotNow}
              messages={messages}
              styles={styles}
            />
          ) : null}
          {late ? (
            <Offer
              title={messages.reminders.late}
              explain={messages.reminders.lateExplain}
              yes={messages.reminders.openSettings}
              onYes={late.onOpenSettings}
              onNotNow={late.onNotNow}
              messages={messages}
              styles={styles}
            />
          ) : null}
          {legend && board.sections.length > 0 ? (
            <View style={styles.legend}>
              {/*
                * One text with the dots inline, read aloud as one -- the dots say nothing to a screen
                * reader -- and with no "High" of its own for anything looking for the form's.
                */}
              <Text
                style={styles.muted}
                accessibilityLabel={messages.legend.spoken(
                  messages.importance.label,
                  importanceByRank.map((level) => messages.importance.levels[level]),
                )}
              >
                {messages.importance.label}:
                {importanceByRank.map((level) => (
                  <Fragment key={level}>
                    {'  '}
                    <View style={[styles.dot, styles.legendDot, styles[`importance${level}`]]} /> {messages.importance.levels[level]}
                  </Fragment>
                ))}
              </Text>
              <Text style={styles.muted}>{messages.legend.overdue}</Text>
              <View style={styles.offerButtons}>
                <Pressable accessibilityRole="button" style={styles.quietButton} onPress={legend.onDismiss}>
                  <Text style={styles.quietButtonText}>{messages.legend.dismiss}</Text>
                </Pressable>
              </View>
            </View>
          ) : null}
          {failure ? (
            <Text accessibilityRole="alert" style={styles.notice}>
              {failure}
            </Text>
          ) : null}
          {board.sections.length === 0 && board.completed.length === 0 ? (
            <Text style={styles.muted}>{messages.board.emptyShort}</Text>
          ) : null}
          {board.sections.map((section) => {
            const title = messages.sections[section.bucket]
            const weekday = sectionWeekday(section.bucket, today, locale)
            return (
              <View key={section.bucket} style={styles.section}>
                {/*
                  * The weekday beside the heading rather than in it (#337): the heading names the
                  * section. Read aloud as one, so a screen reader hears the day with it.
                  */}
                <View
                  style={styles.headingLine}
                  accessible={weekday !== null}
                  accessibilityLabel={weekday ? messages.dates.withWeekday(title, weekday) : undefined}
                >
                  <Text style={[styles.sectionTitle, section.bucket === 'overdue' && styles.overdue]}>{title}</Text>
                  {weekday ? (
                    <View style={styles.weekdayItem}>
                      <Text style={styles.sectionWeekday}>·</Text>
                      <Text testID={`weekday-${section.bucket}`} style={styles.sectionWeekday}>
                        {weekday}
                      </Text>
                    </View>
                  ) : null}
                </View>
                {/* As on the website, the heading already says when a task is due today or tomorrow. */}
                {section.tasks.map((task) => row(task, section.bucket !== 'today' && section.bucket !== 'tomorrow'))}
              </View>
            )
          })}
          {board.completed.length > 0 ? (
            // Closed until its title is tapped, as the website's (#731), and closed again each time
            // the app starts, as the website's on each visit.
            <View style={styles.section}>
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ expanded: completedOpen }}
                style={styles.completedSummary}
                onPress={() => setCompletedOpen((open) => !open)}
              >
                <View style={[styles.disclosure, completedOpen && styles.disclosureOpen]} />
                <Text style={styles.sectionTitle}>{messages.completed.title(board.completed.length)}</Text>
              </Pressable>
              {completedOpen ? (
                <>
                  <View style={styles.completedActions}>
                    <Text style={styles.completedNote}>{messages.completed.note}</Text>
                    {clearable ? (
                      <Pressable
                        accessibilityRole="button"
                        style={({ pressed }) => [styles.mutedButton, pressed && styles.pressed]}
                        onPress={onClearCompleted}
                      >
                        <Text style={styles.mutedButtonText}>{messages.completed.clear}</Text>
                      </Pressable>
                    ) : null}
                  </View>
                  {board.completed.map((task) => row(task, true))}
                </>
              ) : null}
            </View>
          ) : null}
          {/* The documentation's link under the board, as in the website's footer (#731). */}
          <View testID="board-footer" style={styles.boardFooter}>
            <AboutLink messages={messages} styles={styles} inFooter />
          </View>
        </ScrollView>
        {deleted ? (
          <UndoOffer
            key={deleted.key}
            count={deleted.count}
            messages={messages}
            styles={styles}
            onUndo={onUndo}
            onDismiss={onDismissUndo}
            onRoom={setUndoRoom}
          />
        ) : null}
      </View>
      <View style={styles.footer}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={messages.addRow.open}
          style={({ pressed }) => [styles.addRow, pressed && styles.addRowPressed]}
          onPress={onAdd}
        >
          <Text style={styles.addRowText}>+</Text>
          <Text style={[styles.addRowText, styles.addRowWords]}>{messages.addRow.open}</Text>
        </Pressable>
      </View>
    </View>
  )
}

/**
 * A note above the board that offers something once, until answered (#273, #665): what it is, a
 * line on what follows, and Not now beside the button that says yes.
 */
function Offer({
  title,
  explain,
  yes,
  onYes,
  onNotNow,
  messages,
  styles,
}: {
  title: string
  explain: string
  yes: string
  onYes: () => void
  onNotNow: () => void
  messages: Messages
  styles: Styles
}) {
  return (
    <View style={styles.offer}>
      <Text style={styles.description}>{title}</Text>
      <Text style={styles.muted}>{explain}</Text>
      <View style={styles.offerButtons}>
        <Pressable accessibilityRole="button" style={styles.quietButton} onPress={onNotNow}>
          <Text style={styles.quietButtonText}>{messages.reminders.notNow}</Text>
        </Pressable>
        <Pressable accessibilityRole="button" style={styles.quietButton} onPress={onYes}>
          <Text style={styles.quietButtonText}>{yes}</Text>
        </Pressable>
      </View>
    </View>
  )
}

/** The website's undo toast, floating above the add button (#731): instead of "are you sure?". */
function UndoOffer({
  count,
  messages,
  styles,
  onUndo,
  onDismiss,
  onRoom,
}: {
  count: number
  messages: Messages
  styles: Styles
  onUndo: () => void
  onDismiss: () => void
  /** Told how much of the board's end the offer covers, its distance from that end included. */
  onRoom: (room: number) => void
}) {
  useEffect(() => {
    const timer = setTimeout(onDismiss, UNDO_FOR_MS)
    return () => clearTimeout(timer)
  }, [onDismiss])

  return (
    // Taps beside the toast reach the board under it.
    <View testID="undo-place" style={styles.undoPlace} onLayout={(event) => onRoom(event.nativeEvent.layout.height)}>
      <View accessibilityRole="alert" style={styles.undo}>
        <Text style={styles.undoText}>{messages.undo.deleted(count)}</Text>
        <Pressable
          accessibilityRole="button"
          hitSlop={6}
          style={({ pressed }) => [styles.undoAction, pressed && styles.pressed]}
          onPress={onUndo}
        >
          <Text style={styles.undoActionText}>{messages.undo.undo}</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={messages.undo.dismiss}
          hitSlop={6}
          style={({ pressed }) => [styles.undoDismiss, pressed && styles.pressed]}
          onPress={onDismiss}
        >
          <Text style={styles.undoDismissText}>×</Text>
        </Pressable>
      </View>
    </View>
  )
}

/**
 * Whoever is signed in, as the website's avatar (#731): their picture, or their initials on the
 * accent colour, as a missing picture should not read as a broken one -- or, with neither name
 * nor email to take them from, the logo's panda. Decorative: the button around it says what it
 * opens.
 */
function Avatar({ who, styles }: { who: CurrentUser; styles: Styles }) {
  // By address, so that a new picture is tried afresh rather than inheriting the last one's failure.
  const [failed, setFailed] = useState<string | null>(null)
  // The app's own word on the theme, as TaskFestApp's: the board's styles do not say which it is.
  const dark = useColorScheme() === 'dark'
  if (who.pictureUrl && failed !== who.pictureUrl) {
    const url = who.pictureUrl
    return <Image testID="avatar-picture" source={{ uri: url }} style={styles.avatar} onError={() => setFailed(url)} />
  }
  const initials = initialsFor(who.email, who.name)
  if (!initials) {
    // Neither name nor email to take initials from: the logo's panda stands in (Gunnar, #731).
    return <Image testID="avatar-panda" source={dark ? avatarPanda.dark : avatarPanda.light} style={styles.avatar} />
  }
  return (
    <View style={[styles.avatar, styles.avatarInitials]}>
      <Text style={styles.avatarText}>{initials}</Text>
    </View>
  )
}
