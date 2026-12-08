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
