import { StyleSheet } from 'react-native'
import { font } from './fonts'
import type { Theme } from './theme'
import { googleSignInButton } from './web'

/** The app's styles in one theme's colours: one set for every screen, made once per theme. */
export function stylesFor(theme: Theme) {
  // What is typed into the form's fields (#731): the page's text, as on the website.
  const fieldText = { fontSize: 16, fontFamily: font.text, color: theme.text } as const
  // A board section's title and the weekday beside it (#731): 14 pt, upper case, spaced 0.06 em.
  const sectionText = {
    fontSize: 14,
    textTransform: 'uppercase',
    letterSpacing: 0.06 * 14,
    color: theme.textMuted,
  } as const
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: theme.bg, paddingHorizontal: 16 },
    signedOut: { flex: 1, justifyContent: 'center', gap: 16 },
    title: { fontSize: 32, fontFamily: font.brand, color: theme.brandStrong },
    muted: { fontFamily: font.text, color: theme.textMuted },
    notice: { fontFamily: font.text, color: theme.danger },
    button: { backgroundColor: theme.accent, borderRadius: 6, paddingVertical: 12, paddingHorizontal: 16 },
    buttonText: { color: theme.accentContrast, fontFamily: font.strong, textAlign: 'center' },
    // Google's button is its image, rounded as Google draws it, at its own size (#325).
    googleButton: { alignSelf: 'center', borderRadius: 20, overflow: 'hidden' },
    googleImage: { width: googleSignInButton.width, height: googleSignInButton.height },
    // A task's files (#274): on its row as the website's 64 px previews, in the editor as a list.
    // Indented as far as the row's description, past its checkbox.
    fileStrip: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingLeft: 36 },
    fileName: { flexDirection: 'row', alignItems: 'center', gap: 4, maxWidth: 200 },
    preview: { width: 64, height: 64, borderRadius: 6 },
    previewLoading: { backgroundColor: theme.border },
    viewer: { flex: 1, backgroundColor: theme.bg, justifyContent: 'center', paddingVertical: 48 },
    viewedImage: { flex: 1, width: '100%' },
    editorFile: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    pressed: { opacity: 0.7 },
    // The app's text button in the accent colour. Not the website's .button-quiet, which is
    // muted: that one is mutedButton.
    quietButton: { borderRadius: 6, paddingVertical: 12, paddingHorizontal: 16 },
    quietButtonText: { color: theme.accent, fontFamily: font.strong, textAlign: 'center' },
    dangerText: { color: theme.danger, fontFamily: font.strong, textAlign: 'center' },
    disabled: { opacity: 0.5 },
    board: { flex: 1 },
    // The website's 16 between sections (#731). A section's rows touch, as the website's do, each
    // with its own padding and rule.
    boardContent: { paddingVertical: 16, gap: 16 },
    section: {},
    sectionHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
    heading: { fontSize: 18, fontFamily: font.heading, color: theme.text },
    /** A board section's title (#731): the website's, small, upper case and spaced, in the muted colour. */
    sectionTitle: { ...sectionText, fontFamily: font.sectionTitle },
    // A section's title and the weekday beside it (#337), 8 apart, the website's 4 above the rows.
    // Wrapped, the weekday goes to the next line with its dot.
    headingLine: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', columnGap: 8, marginBottom: 4 },
    /** The weekday, with its dot before it, 8 apart. */
    weekdayItem: { flexDirection: 'row', alignItems: 'baseline', gap: 8 },
    sectionWeekday: { ...sectionText, fontFamily: font.sectionWeekday },
    // The completed section's title (#731): the website's summary, its disclosure triangle before
    // it, pointing right while closed and down once open.
    // The whole row, a finger's height, opens it, as the website's summary spans the row.
    completedSummary: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 4, minHeight: 44 },
    disclosure: {
      width: 0,
      height: 0,
      borderLeftWidth: 9,
      borderTopWidth: 5,
      borderBottomWidth: 5,
      borderLeftColor: theme.text,
      borderTopColor: 'transparent',
      borderBottomColor: 'transparent',
    },
    disclosureOpen: { transform: [{ rotate: '90deg' }] },
    // What happens to completed tasks, and Clear, at the right: the website's `.completed-actions`.
    completedActions: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      justifyContent: 'flex-end',
      rowGap: 8,
      columnGap: 16,
    },
    completedNote: { flexGrow: 1, flexShrink: 1, flexBasis: 256, fontSize: 14, fontFamily: font.text, color: theme.textMuted },
    /** The website's quiet button: no ground, the muted colour, a pill a finger's height. */
    mutedButton: { minHeight: 44, paddingHorizontal: 12, borderRadius: 999, justifyContent: 'center' },
    mutedButtonText: { fontFamily: font.text, fontSize: 16, color: theme.textMuted, textAlign: 'center' },
    overdue: { color: theme.danger },
    // A task's row, and its files below it (#274), between one line and the next: the website's
    // spacing and rule (#731).
    rowWithFiles: {
      gap: 8,
      paddingVertical: 8,
      paddingHorizontal: 4,
      borderBottomWidth: 1,
      borderBottomColor: theme.border,
    },
    row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    // The checkbox at the top of a task's row, as on the website (#731): beside a description's
    // first line, however many it wraps to.
    taskRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
    rowBody: { flex: 1 },
    // The website's checkbox (#731): a rounded box with a field's edge, filled in --brand-strong
    // once done, with a drawn tick in it.
    check: {
      width: 24,
      height: 24,
      borderRadius: 8,
      borderWidth: 2,
      borderColor: theme.fieldEdge,
      alignItems: 'center',
      justifyContent: 'center',
    },
    checked: { backgroundColor: theme.brandStrong, borderColor: theme.brandStrong },
    /** The box's room on a row without one. */
    checkRoom: { width: 24 },
    // The website's tick: an L of two borders turned 45°. Its margin of -2, which the centring
    // halves as the website's grid does, raises it by 1: the turned L's corner sits low.
    tick: {
      width: 8.5,
      height: 13.5,
      marginTop: -2,
      borderColor: theme.accentContrast,
      borderRightWidth: 2.5,
      borderBottomWidth: 2.5,
      transform: [{ rotate: '45deg' }],
    },
    /**
     * A task's description on its row: the website's body text, 16 on lines of 22.4 (#731), beside
     * which the 24 px box overhangs by under a pixel, as on the website.
     */
    taskDescription: { fontSize: 16, lineHeight: 22.4, fontFamily: font.text, color: theme.text },
    // The line under it (#731): the importance dot, then when the task is due, its items apart.
    // 2 below the description: the website's optical nudge.
    meta: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8, marginTop: 2 },
    /** An item of the meta line after the first, with the "·" before it. */
    metaItem: { flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 1 },
    metaText: { fontSize: 14, lineHeight: 19.6, fontFamily: font.text, color: theme.textMuted },
    /** A due time (#476): its digits keep their width, so rows' times line up, as on the website. */
    time: { fontVariant: ['tabular-nums'], flexShrink: 1 },
    // As on the website, a ring in the level's colour, told apart by fill as well (#335): hollow,
    // solid, solid with a halo.
    dot: { width: 9, height: 9, borderRadius: 4.5, borderWidth: 2 },
    importanceLOW: { borderColor: theme.importanceLow },
    importanceMEDIUM: { borderColor: theme.importanceMedium, backgroundColor: theme.importanceMedium },
    importanceHIGH: {
      borderColor: theme.importanceHigh,
      backgroundColor: theme.importanceHigh,
      boxShadow: `0 0 0 2px ${theme.importanceHigh}4D`,
    },
    unknownDot: { borderColor: theme.textMuted },
    description: { flex: 1, fontFamily: font.text, color: theme.text },
    done: { color: theme.textMuted, textDecorationLine: 'line-through' },
    footer: { paddingVertical: 8, gap: 8 },
    // The website's undo toast (#731): the page's colours turned round, on a shadow, floating 24
    // above the board's end, as the website's above the window's, so that the add button below
    // stays in reach. Taps beside it reach the board.
    undoPlace: { position: 'absolute', left: 0, right: 0, bottom: 0, alignItems: 'center', paddingBottom: 24, pointerEvents: 'box-none' },
    undo: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      paddingVertical: 8,
      paddingRight: 8,
      paddingLeft: 16,
      borderRadius: 6,
      backgroundColor: theme.text,
      boxShadow: '0 6px 20px rgba(0, 0, 0, 0.24)',
    },
    undoText: { flexShrink: 1, fontSize: 16, fontFamily: font.text, color: theme.bg },
    undoAction: { minHeight: 36, paddingHorizontal: 12, borderRadius: 8, justifyContent: 'center' },
    undoActionText: { fontSize: 16, fontFamily: font.strong, color: theme.bg },
    undoDismiss: { width: 32, height: 32, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
    undoDismissText: { fontSize: 16, fontFamily: font.text, color: theme.bg },
    formScreen: { flex: 1, backgroundColor: theme.bg },
    form: { padding: 16, gap: 16 },
    formTitle: { fontSize: 20, fontFamily: font.heading, color: theme.text },
    label: { color: theme.textMuted, fontFamily: font.strong },
    input: {
      // A field's edge is the muted colour, as on the website: the border grey is too faint for one.
      borderWidth: 1,
      borderColor: theme.fieldEdge,
      borderRadius: 6,
      padding: 12,
      fontFamily: font.text,
      color: theme.text,
      backgroundColor: theme.surfaceRaised,
    },
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    // The website's chips (#731): muted pills on the page's surface, filled in the accent once chosen.
    chip: {
      minHeight: 36,
      paddingHorizontal: 16,
      borderWidth: 1,
      borderColor: theme.fieldEdge,
      borderRadius: 999,
      backgroundColor: theme.surface,
      justifyContent: 'center',
    },
    chipActive: { backgroundColor: theme.accent, borderColor: theme.accent },
    chipText: { fontFamily: font.text, fontSize: 14, color: theme.textMuted },
    chipTextActive: { fontFamily: font.strong, fontSize: 14, color: theme.accentContrast },
    // The form's description (#731): the website's, no box, on a line in the accent colour.
    descriptionInput: {
      ...fieldText,
      minHeight: 44,
      paddingHorizontal: 4,
      borderBottomWidth: 2,
      borderBottomColor: theme.accent,
    },
    // The form's other fields and their names (#731), as the website's: small, muted names over
    // fields with a field's edge on the page's surface.
    fieldLabel: { fontSize: 14, fontFamily: font.text, color: theme.textMuted },
    field: {
      minHeight: 44,
      paddingHorizontal: 8,
      borderWidth: 1,
      borderColor: theme.fieldEdge,
      borderRadius: 6,
      backgroundColor: theme.surface,
      ...fieldText,
    },
    /** The website's primary button (#731): a pill filled in the accent colour. */
    primaryButton: {
      minHeight: 44,
      paddingHorizontal: 24,
      borderRadius: 999,
      backgroundColor: theme.accent,
      alignItems: 'center',
      justifyContent: 'center',
    },
    primaryButtonText: { fontSize: 16, fontFamily: font.strong, color: theme.accentContrast },
    // The board's way to add a task (#731), at its foot: the website's quiet row, a plus before
    // its words in the accent colour, raised a little while pressed as the website's on hover.
    addRow: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 44, paddingHorizontal: 8, borderRadius: 6 },
    addRowPressed: { backgroundColor: theme.surfaceRaised },
    addRowText: { fontSize: 16, fontFamily: font.medium, color: theme.accent },
    /** Its words, which wrap rather than leave the screen, in German or with large text. */
    addRowWords: { flexShrink: 1 },
    // Wrapped rather than pushing Add off a narrow screen, in German or with large text (#679).
    formButtons: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
    formDelete: { alignSelf: 'flex-start' },
    formFields: { flex: 1 },
    // The form's head, Cancel and Add above its fields, which the keyboard never covers (#679).
    formHead: { padding: 16, gap: 12, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: theme.border },
    // The website's band of the logo's green along the top (#731), the screen's whole width.
    brandBand: { height: 4, marginHorizontal: -16, backgroundColor: theme.brand },
    // The website's head (#731): the name, and the avatar at the other end, over a rule.
    boardHead: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      justifyContent: 'space-between',
      alignItems: 'center',
      gap: 16,
      paddingTop: 16,
      paddingBottom: 12,
      borderBottomWidth: 1,
      borderBottomColor: theme.border,
    },
    appTitle: { fontSize: 24, fontFamily: font.brand, letterSpacing: -0.01 * 24, color: theme.accent },
    avatar: { width: 28, height: 28, borderRadius: 14 },
    avatarInitials: { alignItems: 'center', justifyContent: 'center', backgroundColor: theme.accent },
    avatarText: { fontSize: 14, fontFamily: font.strong, letterSpacing: 0.02 * 14, color: theme.accentContrast },
    // The website's footer under the board (#731): 48 below it, over a rule.
    boardFooter: { marginTop: 32, paddingTop: 16, borderTopWidth: 1, borderTopColor: theme.border, flexDirection: 'row' },
    // The sign-in's link to the documentation, at its top right as on the board (#384); laid over
    // the screen, so the sign-in below stays centred on it.
    signedOutHead: { position: 'absolute', top: 8, right: 0, zIndex: 1 },
    /** A zoned task's zone on its row (#523), in the brand's green that may carry text. */
    // Its own face, neither red nor bold beside an overdue date, as on the website.
    zone: { color: theme.brandStrong, fontFamily: font.text },
    account: { gap: 8 },
    dangerButton: { borderWidth: 1, borderColor: theme.danger, borderRadius: 6, paddingVertical: 12, paddingHorizontal: 16 },
    offerButtons: { flexDirection: 'row', justifyContent: 'flex-end' },
    /** What the colours mean (#335): the offline note's box, with room on both sides. */
    legend: { backgroundColor: theme.surfaceRaised, borderRadius: 6, paddingHorizontal: 16, gap: 4, paddingTop: 12 },
    /** An overdue date on a row: the website's `.task-due--overdue` (#335). */
    overdueDate: { color: theme.danger, fontFamily: font.strong },
    /** An importance dot inline in the legend's text, sat on its line. */
    legendDot: { marginBottom: 1 },
    offline: { backgroundColor: theme.surfaceRaised, borderRadius: 6, paddingLeft: 16, gap: 4, paddingTop: 12 },
    /** The reminders' offer: the offline note's box, with room on the right for its wrapped explanation (#336). */
    offer: { backgroundColor: theme.surfaceRaised, borderRadius: 6, paddingHorizontal: 16, gap: 4, paddingTop: 12 },
    confirm: { backgroundColor: theme.surfaceRaised, borderRadius: 6, padding: 16, gap: 12 },
    // Stacked: side by side, the two answers do not fit a phone's width.
    confirmButtons: { gap: 8 },
    legal: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', alignItems: 'center', columnGap: 16, rowGap: 4 },
    legalLink: { fontFamily: font.text, color: theme.accent, paddingVertical: 8 },
  })
}

/** The styles every screen is handed. */
export type Styles = ReturnType<typeof stylesFor>
