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

/** The colour a declaration such as `2px solid var(--field-edge)` names: `--field-edge`. */
function colour(value: string) {
  const name = /var\((--[a-z0-9-]+)\)/.exec(value)?.[1]
  if (!name) throw new Error(`${value} names no colour of the website's`)
  return name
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
