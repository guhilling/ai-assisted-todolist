import { font } from './fonts'
import { stylesFor } from './styles'
import { cssName, websiteBlock } from './testing'
import { light, type Theme } from './theme'

/**
 * The app's sizes and shapes beside the website's (#731), as `theme.test.ts` sets its colours
 * beside them. A size in `App.css` may be a custom property of its `:root`; a colour is checked by
 * its name, against styles made with each colour's name for its value, since two colours can have
 * the same value and only one of them is the website's.
 */
const root = websiteBlock(':root')

/** The website's rule for exactly `selector`. */
function rule(selector: string) {
  return websiteBlock(`\n${selector} {`)
}

/** `24px` as 24, `0.875rem` as 14, `var(--space-6)` as its value at `:root`; `2px solid …` as 2. */
function px(value: string): number {
  const first = value.split(/\s+/)[0]
  const property = /^var\((--[a-z0-9-]+)\)$/.exec(first)?.[1]
  if (property) {
    if (!(property in root)) throw new Error(`App.css's :root has no ${property}`)
    return px(root[property])
  }
  return Number.parseFloat(first) * (first.endsWith('rem') ? px(root['font-size']) : 1)
}

/** The custom property a declaration such as `2px solid var(--field-edge)` names: `--field-edge`. */
function colour(value: string) {
  const name = /var\((--[a-z0-9-]+)\)/.exec(value)?.[1]
  if (!name) throw new Error(`${value} names no custom property of the website's`)
  return name
}

/** The app's faces for the website's families: one static font per weight (`fonts.ts`). */
const families: Record<string, string> = { '--font-brand': 'Quicksand', '--font-heading': 'SpaceGrotesk', '--font-text': 'InterTight' }
const weights: Record<string, string> = { '400': 'Regular', '500': 'Medium', '600': 'SemiBold', '700': 'Bold' }

/** The app's font for a rule's family and weight: `SpaceGrotesk-SemiBold` for headings at 600. */
function face(declarations: Record<string, string>) {
  return `${families[colour(declarations['font-family'])]}-${weights[declarations['font-weight'] ?? '400']}`
}

/** A letter spacing in em, such as `0.06em`, in points at the given size. */
function spacing(value: string, size: number) {
  return Number.parseFloat(value) * size
}

const styles = stylesFor(Object.fromEntries(Object.keys(light).map((key) => [key, cssName(key)])) as Theme)

describe('the app’s checkbox', () => {
  const box = rule('.task-check')

  it('is the website’s rounded box', () => {
    expect(styles.check).toMatchObject({
      width: px(box.width),
      height: px(box.height),
      borderRadius: px(box['border-radius']),
      borderWidth: px(box.border),
      borderColor: colour(box.border),
    })
  })

  it('is filled as the website’s once done', () => {
    const checked = rule('.task-check:checked')

    expect(styles.checked).toMatchObject({
      backgroundColor: colour(checked.background),
      borderColor: colour(checked['border-color']),
    })
  })

  it('holds the website’s drawn tick', () => {
    const tick = rule('.task-check:checked::after')
    const [, right, bottom] = tick['border-width'].split(/\s+/).map((width) => px(width))

    // The website's borders come on top of its pseudo-element's size; the app's are inside it.
    expect(styles.tick).toMatchObject({
      width: px(tick.width) + right,
      height: px(tick.height) + bottom,
      marginTop: px(tick['margin-top']),
      borderRightWidth: right,
      borderBottomWidth: bottom,
      borderColor: colour(tick.border),
      transform: [{ rotate: /rotate\((.+)\)/.exec(tick.transform)?.[1] }],
    })
  })

  it('stands at the top of its row, as the website’s does', () => {
    expect(styles.taskRow.alignItems).toBe(rule('.task-row')['align-items'])
  })
})

describe('the app’s task row', () => {
  const row = rule('.task-row')

  it('has the website’s spacing and rule', () => {
    const [vertical, horizontal] = row.padding.split(/\s+/).map((value) => px(value))

    expect(styles.taskRow.gap).toBe(px(row.gap))
    expect(styles.rowWithFiles).toMatchObject({
      paddingVertical: vertical,
      paddingHorizontal: horizontal,
      borderBottomWidth: px(row['border-bottom']),
      borderBottomColor: colour(row['border-bottom']),
    })
  })

  it('has its files where the website’s are: under the meta line, as far in as the description', () => {
    expect(styles.rowWithFiles.gap).toBe(px(rule('.attachment-list').margin.split(/\s+/)[0]))
    expect(styles.fileStrip.paddingLeft).toBe(styles.check.width + styles.taskRow.gap)
    expect(styles.checkRoom.width).toBe(styles.check.width)
  })

  it('says its description in the website’s body text', () => {
    expect(styles.taskDescription).toMatchObject({ fontSize: px(root['font-size']), color: colour(root.color) })
    expect(styles.taskDescription.lineHeight).toBeCloseTo(px(root['font-size']) * Number(root['line-height']))
  })

  it('has the website’s meta line under it', () => {
    const meta = rule('.task-meta')

    expect(styles.metaItem.gap).toBe(px(rule('.task-meta > * + *::before')['margin-right']))

    expect(styles.meta).toMatchObject({
      gap: px(meta.gap),
      marginTop: px(meta.margin),
      flexWrap: meta['flex-wrap'],
      alignItems: meta['align-items'],
    })
    expect(styles.metaText).toMatchObject({ fontSize: px(meta['font-size']), color: colour(meta.color) })
    expect(styles.metaText.lineHeight).toBeCloseTo(px(meta['font-size']) * Number(root['line-height']))
    // A zone's own face, regular even beside an overdue date's bold.
    expect(rule('.task-zone')['font-weight']).toBe('400')
    expect(styles.zone).toMatchObject({ color: colour(rule('.task-zone').color), fontFamily: font.text })
  })

  it('wraps a long time inside the row, as the website’s flex items do', () => {
    // A browser's flex item shrinks to its text's narrowest and wraps it; React Native's does not
    // shrink unless told, and "Tue 01:00, Mon 19:00 here" in large text would run past the row.
    expect(styles.metaItem.flexShrink).toBe(1)
    expect(styles.time.flexShrink).toBe(1)
  })

  it('marks importance with the website’s dot, ringed on every level', () => {
    const dot = rule('.task-importance')

    expect(styles.dot).toMatchObject({
      width: px(dot.width),
      height: px(dot.height),
      borderRadius: px(dot.width) / 2,
      borderWidth: px(dot.border),
    })
    for (const level of ['LOW', 'MEDIUM', 'HIGH'] as const) {
      expect(styles[`importance${level}`].borderColor).toBe(colour(rule(`.task-importance--${level.toLowerCase()}`).color))
    }
  })
})

describe('the app’s sections', () => {
  const title = rule('.section-title')
  const weekday = rule('.section-weekday')

  it('head each with the website’s small upper-case title', () => {
    expect(styles.sectionTitle).toMatchObject({
      fontFamily: face(title),
      fontSize: px(title['font-size']),
      textTransform: title['text-transform'],
      color: colour(title.color),
    })
    expect(styles.sectionTitle.letterSpacing).toBeCloseTo(spacing(title['letter-spacing'], px(title['font-size'])))
    expect(styles.overdue.color).toBe(colour(rule('.section-title--overdue').color))
  })

  it('name the day beside Today and Tomorrow as the website does, after a dot', () => {
    expect(styles.sectionWeekday).toMatchObject({
      fontFamily: face(weekday),
      fontSize: px(weekday['font-size']),
      textTransform: weekday['text-transform'],
      color: colour(weekday.color),
    })
    expect(styles.sectionWeekday.letterSpacing).toBeCloseTo(spacing(weekday['letter-spacing'], px(weekday['font-size'])))
    // The website's gap between the title and the weekday, and its dot's margin before the day.
    expect(styles.headingLine.columnGap).toBe(px(rule('.section-head').gap))
    expect(styles.weekdayItem.gap).toBe(px(rule('.section-weekday::before')['margin-right']))
  })

  it('stand as far apart as the website’s, their rows close under their titles and to each other', () => {
    expect(styles.boardContent.gap).toBe(px(rule('.task-section')['margin-top']))
    expect(styles.headingLine.marginBottom).toBe(px(title.margin.split(/\s+/)[2]))
    // The website's list puts nothing between its rows.
    expect(rule('.task-list')).toMatchObject({ margin: '0', padding: '0' })
    expect(styles.section).toEqual({})
  })
})

describe('the app’s offer to undo a delete', () => {
  const toast = rule('.undo-toast')
  const action = rule('.undo-action')
  const dismiss = rule('.undo-dismiss')

  it('is the website’s toast: the page’s colours turned round, raised on a shadow', () => {
    const [top, right, bottom, left] = toast.padding.split(/\s+/).map((value) => px(value))

    expect(top).toBe(bottom)
    expect(styles.undo).toMatchObject({
      gap: px(toast.gap),
      paddingVertical: top,
      paddingRight: right,
      paddingLeft: left,
      borderRadius: px(toast['border-radius']),
      backgroundColor: colour(toast.background),
      // rgb(0 0 0 / 24%) written as rgba(), the form React Native reads on both platforms.
      boxShadow: toast['box-shadow'].replace(/rgb\((\d+) (\d+) (\d+) \/ ([\d.]+)%\)/, (_, r, g, b, a) => `rgba(${r}, ${g}, ${b}, ${Number(a) / 100})`),
    })
    expect(styles.undoText).toMatchObject({ color: colour(toast.color), fontSize: px(root['font-size']) })
  })

  it('floats the website’s distance above what is below it', () => {
    expect(styles.undoPlace.paddingBottom).toBe(px(toast.bottom))
  })

  it('offers Undo and × as the website’s compact buttons', () => {
    expect(styles.undoAction).toMatchObject({
      minHeight: px(action['min-height']),
      paddingHorizontal: px(action.padding.split(/\s+/)[1]),
      borderRadius: px(action['border-radius']),
    })
    expect(styles.undoActionText).toMatchObject({ fontFamily: face({ 'font-family': 'var(--font-text)', 'font-weight': action['font-weight'] }), color: colour(toast.color) })
    expect(styles.undoDismiss).toMatchObject({ width: px(dismiss.width), height: px(dismiss.height), borderRadius: px(dismiss['border-radius']) })
    expect(styles.undoActionText.fontSize).toBe(px(root['font-size']))
    expect(styles.undoDismissText).toMatchObject({ fontSize: px(dismiss['font-size']), color: colour(toast.color) })
  })
})

describe('the app’s completed section', () => {
  const summary = rule('.completed-section > summary')
  const actions = rule('.completed-actions')
  const note = rule('.completed-note')
  const quiet = rule('.button-quiet')

  it('opens from its title, the website’s summary', () => {
    expect(styles.completedSummary.paddingVertical).toBe(px(summary.padding))
  })

  it('says what happens to completed tasks, and offers Clear, as the website’s', () => {
    const [rowGap, columnGap] = actions.gap.split(/\s+/).map((value) => px(value))

    expect(styles.completedActions).toMatchObject({
      flexWrap: actions['flex-wrap'],
      alignItems: actions['align-items'],
      justifyContent: actions['justify-content'],
      rowGap,
      columnGap,
    })
    const [grow, shrink, basis] = note.flex.split(/\s+/)
    expect(styles.completedNote).toMatchObject({
      flexGrow: Number(grow),
      flexShrink: Number(shrink),
      flexBasis: px(basis),
      fontSize: px(note['font-size']),
      color: colour(note.color),
    })
    expect(styles.mutedButton).toMatchObject({
      minHeight: px(quiet['min-height']),
      paddingHorizontal: px(quiet.padding.split(/\s+/)[1]),
      borderRadius: px(quiet['border-radius']),
    })
    // A button's text is the page's 1rem, as the website's buttons inherit it.
    expect(styles.mutedButtonText).toMatchObject({ color: colour(quiet.color), fontSize: px(root['font-size']) })
  })
})

describe('the app’s way to add a task', () => {
  const row = rule('.add-row')
  const description = rule('.add-description')
  const chip = rule('.chip')
  const active = rule('.chip--active')
  const primary = rule('.button-primary')
  const field = rule('.add-field')
  const input = rule('.add-field input,\n.add-field select')

  it('is the website’s quiet row, a plus before its words in the accent colour', () => {
    expect(styles.addRow).toMatchObject({
      minHeight: px(row['min-height']),
      gap: px(row.gap),
      paddingHorizontal: px(row.padding.split(/\s+/)[1]),
      borderRadius: px(row['border-radius']),
    })
    expect(styles.addRowPressed.backgroundColor).toBe(colour(rule('.add-row:hover').background))
    expect(styles.addRowText).toMatchObject({
      color: colour(row.color),
      fontFamily: face({ 'font-family': 'var(--font-text)', 'font-weight': row['font-weight'] }),
      fontSize: px(root['font-size']),
    })
  })

  it('takes the description on the website’s underline', () => {
    const [width, , edge] = description['border-bottom'].split(/\s+/)

    expect(styles.descriptionInput).toMatchObject({
      minHeight: px(description['min-height']),
      paddingHorizontal: px(description.padding.split(/\s+/)[1]),
      borderBottomWidth: px(width),
      borderBottomColor: colour(edge),
      fontSize: px(description['font-size']),
    })
  })

  it('offers its choices as the website’s pills', () => {
    expect(styles.chip).toMatchObject({
      minHeight: px(chip['min-height']),
      paddingHorizontal: px(chip.padding.split(/\s+/)[1]),
      borderWidth: px(chip.border),
      borderColor: colour(chip.border),
      borderRadius: px(chip['border-radius']),
      backgroundColor: colour(chip.background),
    })
    expect(styles.chipText).toMatchObject({ color: colour(chip.color), fontSize: px(chip['font-size']) })
    expect(styles.chipActive).toMatchObject({ borderColor: colour(active['border-color']), backgroundColor: colour(active.background) })
    expect(styles.chipTextActive).toMatchObject({
      color: colour(active.color),
      fontSize: px(chip['font-size']),
      fontFamily: face({ 'font-family': 'var(--font-text)', 'font-weight': active['font-weight'] }),
    })
  })

  it('names its fields as the website’s, small and muted, over the website’s fields', () => {
    expect(styles.fieldLabel).toMatchObject({ fontSize: px(field['font-size']), color: colour(field.color), fontFamily: font.text })
    expect(styles.field).toMatchObject({
      minHeight: px(input['min-height']),
      paddingHorizontal: px(input.padding.split(/\s+/)[1]),
      borderWidth: px(input.border),
      borderColor: colour(input.border),
      borderRadius: px(input['border-radius']),
      backgroundColor: colour(input.background),
    })
  })

  it('adds with the website’s filled pill', () => {
    expect(styles.primaryButton).toMatchObject({
      minHeight: px(primary['min-height']),
      paddingHorizontal: px(primary.padding.split(/\s+/)[1]),
      borderRadius: px(primary['border-radius']),
      backgroundColor: colour(primary.background),
    })
    expect(styles.primaryButtonText).toMatchObject({
      color: colour(primary.color),
      fontFamily: face({ 'font-family': 'var(--font-text)', 'font-weight': primary['font-weight'] }),
    })
  })
})

describe('the app’s head of the board', () => {
  const header = rule('.app-header')
  const title = rule('.app-title')
  const avatar = rule('.user-avatar')
  const initials = rule('.user-avatar--initials')

  it('has the website’s band of the logo’s green along its top', () => {
    const [width, , band] = rule('html')['border-top'].split(/\s+/)

    expect(styles.brandBand).toMatchObject({ height: px(width), backgroundColor: colour(band) })
  })

  it('names the app as the website does, in the accent colour, over the website’s rule', () => {
    expect(styles.appTitle).toMatchObject({
      fontSize: px(title['font-size']),
      fontFamily: `Quicksand-${weights[title['font-weight']]}`,
      color: colour(title.color),
    })
    expect(styles.appTitle.letterSpacing).toBeCloseTo(spacing(title['letter-spacing'], px(title['font-size'])))
    expect(styles.boardHead).toMatchObject({
      paddingBottom: px(header['padding-bottom']),
      borderBottomWidth: px(header['border-bottom']),
      borderBottomColor: colour(header['border-bottom']),
      gap: px(header.gap),
    })
  })

  it('shows whoever is signed in as the website’s avatar', () => {
    expect(styles.avatar).toMatchObject({ width: px(avatar.width), height: px(avatar.height), borderRadius: px(avatar.width) / 2 })
    expect(styles.avatarInitials.backgroundColor).toBe(colour(initials.background))
    expect(styles.avatarText).toMatchObject({
      fontSize: px(initials['font-size']),
      color: colour(initials.color),
      fontFamily: face({ 'font-family': 'var(--font-text)', 'font-weight': initials['font-weight'] }),
    })
    expect(styles.avatarText.letterSpacing).toBeCloseTo(spacing(initials['letter-spacing'], px(initials['font-size'])))
  })

  it('ends the board with the website’s footer rule', () => {
    const footer = rule('.legal-footer')

    expect(styles.boardFooter).toMatchObject({
      paddingTop: px(footer['padding-top']),
      borderTopWidth: px(footer['border-top']),
      borderTopColor: colour(footer['border-top']),
    })
  })
})
