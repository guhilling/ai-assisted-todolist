// @vitest-environment node
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'
import { APP, SITE, rewrite, themeOf, tokens } from './colours.mjs'

const require = createRequire(import.meta.url)
const theme = themeOf(require('@guhilling/design/themes.json'))
const palette = require('@guhilling/design/palette.json')
const appCss = new URL('../src/App.css', import.meta.url)
const siteCss = new URL('../../.github/scripts/site.css', import.meta.url)

describe('the colours from @guhilling/design', () => {
  it("are what App.css holds: npm run generate:colours writes them", () => {
    const css = readFileSync(appCss, 'utf8')
    expect(rewrite(css, APP, theme, palette)).toBe(css)
  })

  it("are what the documentation site's site.css holds", () => {
    const css = readFileSync(siteCss, 'utf8')
    expect(rewrite(css, SITE, theme, palette)).toBe(css)
  })

  it("give the strong brand the theme's brand, the green, in each scheme", () => {
    for (const scheme of ['light', 'dark']) {
      expect(tokens(APP, scheme, theme, palette)['brand-strong'])
        .toEqual({ value: theme[scheme].brand, from: 'brand' })
    }
  })

  it('give a high importance the error in light and the light red, not a role, in dark', () => {
    expect(tokens(APP, 'light', theme, palette)['importance-high']).toEqual(
      { value: theme.light.error, from: 'error' })
    expect(tokens(APP, 'dark', theme, palette)['importance-high']).toEqual(
      { value: palette['light-red'], from: 'palette light-red' })
  })

  it("follow a change in the theme", () => {
    const changed = structuredClone(theme)
    changed.dark.error = '#ff0000'
    const css = rewrite(readFileSync(appCss, 'utf8'), APP, changed, palette)
    expect(css).toContain('--danger: #ff0000; /* error */')
  })

  it('refuse a stylesheet without its markers, or with one twice', () => {
    expect(() => rewrite(':root {\n  --bg: #fff;\n}\n', APP, theme, palette))
      .toThrow('colours:light:start')
    const once = '  /* colours:light:start */\n  /* colours:light:end */\n'
    expect(() => rewrite(once + once, APP, theme, palette)).toThrow('colours:light:start')
  })

  it('refuse a role the theme does not have, or a colour the palette does not', () => {
    expect(() => tokens({ bg: 'bakground' }, 'light', theme, palette))
      .toThrow('bg: no role in the light theme: bakground')
    expect(() => tokens({ bg: { palette: 'mauve' } }, 'light', theme, palette))
      .toThrow('bg: no palette colour mauve')
    expect(() => tokens({ bg: { palette: 'constructor' } }, 'light', theme, palette))
      .toThrow('bg: no palette colour constructor')
  })

  it('refuse a source without the scheme, and a value that is no colour', () => {
    expect(() => tokens({ bg: { light: 'background' } }, 'dark', theme, palette))
      .toThrow('bg: no source for dark')
    expect(() => tokens({ bg: 'background' }, 'light', { light: { background: 'white' } }, palette))
      .toThrow('bg: role in the light theme: background is white, no colour')
  })

  it('refuse a block with a second end marker inside it', () => {
    const css = readFileSync(appCss, 'utf8')
      .replace('--surface:', '/* colours:light:end */\n  --surface:')
    expect(() => rewrite(css, APP, theme, palette)).toThrow('not 1 and 2 times')
  })

  it('refuse a package without the theme', () => {
    expect(() => themeOf({ hilling: theme })).toThrow('@guhilling/design has no theme taskfest')
  })

  it('keep a stylesheet with Windows line endings as it is', () => {
    const css = readFileSync(appCss, 'utf8').replace(/\r?\n/g, '\r\n')
    expect(rewrite(css, APP, theme, palette)).toBe(css)
  })
})
