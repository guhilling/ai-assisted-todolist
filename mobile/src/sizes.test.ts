import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { stylesFor } from './styles'
import { light } from './theme'

/**
 * The app's sizes and shapes beside the website's (#731), as `theme.test.ts` sets its colours
 * beside them: read from `App.css`, each `var(--…)` in it replaced by its light value at `:root`.
 */
const css = readFileSync(join(__dirname, '../../frontend/src/App.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')

/** The declarations of the first block that follows `marker`. */
function block(marker: string) {
  const start = css.indexOf(marker)
  if (start < 0) throw new Error(`App.css has no ${marker}`)
  const body = css.slice(css.indexOf('{', start) + 1, css.indexOf('}', start))
  return Object.fromEntries([...body.matchAll(/([a-z0-9-]+):\s*([^;]+);/g)].map((match) => [match[1], match[2].trim()]))
}

const root = block(':root')

/** The website's rule for exactly `selector`, its custom properties resolved. */
function rule(selector: string): Record<string, string> {
  return Object.fromEntries(
    Object.entries(block(`\n${selector} {`)).map(([name, value]) => [
      name,
      value.replace(/var\((--[a-z0-9-]+)\)/g, (_, property: string) => root[property]),
    ]),
  )
}

/** The website's 1rem, its `:root`'s font size. */
const REM = Number.parseFloat(root['font-size'])

/** `24px` as 24, `0.875rem` as 14; `2px solid …` as 2. */
function px(value: string): number {
  return Number.parseFloat(value) * (value.split(/\s+/)[0].endsWith('rem') ? REM : 1)
}

const styles = stylesFor(light)

describe('the app’s checkbox', () => {
  const box = rule('.task-check')

  it('is the website’s rounded box', () => {
    expect(styles.check).toMatchObject({
      width: px(box.width),
      height: px(box.height),
      borderRadius: px(box['border-radius']),
      borderWidth: px(box.border),
      borderColor: box.border.split(/\s+/)[2],
    })
  })

  it('is filled as the website’s once done', () => {
    const checked = rule('.task-check:checked')

    expect(styles.checked).toMatchObject({ backgroundColor: checked.background, borderColor: checked['border-color'] })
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
      borderColor: tick.border.split(/\s+/)[1],
      transform: [{ rotate: tick.transform.match(/rotate\((.+)\)/)?.[1] }],
    })
  })

  it('stands at the top of its row, as the website’s does', () => {
    expect(styles.row.alignItems).toBe(rule('.task-row')['align-items'])
  })
})

describe('the app’s task row', () => {
  const row = rule('.task-row')
  it('has the website’s spacing and rule', () => {
    const [vertical, horizontal] = row.padding.split(/\s+/).map((value) => px(value))

    expect(styles.row.gap).toBe(px(row.gap))
    expect(styles.rowWithFiles).toMatchObject({
      paddingVertical: vertical,
      paddingHorizontal: horizontal,
      borderBottomWidth: px(row['border-bottom']),
    })
  })

  it('says its description in the website’s body text', () => {
    expect(styles.taskDescription).toMatchObject({
      fontSize: px(root['font-size']),
      lineHeight: px(root['font-size']) * Number(root['line-height']),
    })
  })

  it('has the website’s meta line under it', () => {
    const meta = rule('.task-meta')

    expect(styles.meta).toMatchObject({
      gap: px(meta.gap),
      marginTop: px(meta.margin),
      flexWrap: meta['flex-wrap'],
      alignItems: meta['align-items'],
    })
    expect(styles.metaText).toMatchObject({
      fontSize: px(meta['font-size']),
      lineHeight: px(meta['font-size']) * Number(root['line-height']),
      color: meta.color,
    })
  })

  it('marks importance with the website’s dot, ringed on every level', () => {
    const dot = rule('.task-importance')

    expect(styles.dot).toMatchObject({
      width: px(dot.width),
      height: px(dot.height),
      borderRadius: px(dot.width) / 2,
      borderWidth: px(dot.border),
    })
  })
})
