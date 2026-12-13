// @vitest-environment node
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'
import { APP, SITE, THEME, rewrite, tokens } from './colours.mjs'

const require = createRequire(import.meta.url)
const themes = require('@guhilling/design/themes.json')
const palette = require('@guhilling/design/palette.json')
const appCss = new URL('../src/App.css', import.meta.url)
const siteCss = new URL('../../.github/scripts/site.css', import.meta.url)

describe('the colours from @guhilling/design', () => {
  it("are what App.css holds: npm run generate:colours writes them", () => {
    const css = readFileSync(appCss, 'utf8')
    expect(rewrite(css, APP, themes[THEME], palette)).toBe(css)
  })

  it("are what the documentation site's site.css holds", () => {
    const css = readFileSync(siteCss, 'utf8')
    expect(rewrite(css, SITE, themes[THEME], palette)).toBe(css)
  })

  it("give the strong brand the theme's green, darker on white", () => {
    expect(tokens(APP, 'light', themes[THEME], palette)['brand-strong'].value).toBe('#58791d')
    expect(tokens(APP, 'dark', themes[THEME], palette)['brand-strong'].value).toBe('#7eae2a')
  })

  it('give a high importance the error red in light and the light red, not a role, in dark', () => {
    expect(tokens(APP, 'light', themes[THEME], palette)['importance-high']).toEqual(
      { value: '#b42318', from: 'error' })
    expect(tokens(APP, 'dark', themes[THEME], palette)['importance-high']).toEqual(
      { value: '#f04438', from: 'palette light-red' })
  })

  it("follow a change in the theme", () => {
    const changed = structuredClone(themes[THEME])
    changed.dark.error = '#ff0000'
    const css = rewrite(readFileSync(appCss, 'utf8'), APP, changed, palette)
    expect(css).toContain('--danger: #ff0000; /* error */')
  })

  it('refuse a stylesheet without its markers, or with one twice', () => {
    expect(() => rewrite(':root {\n  --bg: #fff;\n}\n', APP, themes[THEME], palette))
      .toThrow('colours:light:start')
    const once = '  /* colours:light:start */\n  /* colours:light:end */\n'
    expect(() => rewrite(once + once, APP, themes[THEME], palette)).toThrow('colours:light:start')
  })

  it('refuse a role the theme does not have, or a colour the palette does not', () => {
    expect(() => tokens({ bg: 'bakground' }, 'light', themes[THEME], palette))
      .toThrow('bg: no role bakground')
    expect(() => tokens({ bg: { palette: 'mauve' } }, 'light', themes[THEME], palette))
      .toThrow('bg: no palette colour mauve')
  })
})
