/**
 * TaskFest's colour tokens, written from @guhilling/design (design#14): `npm run generate:colours`.
 *
 * The colours are the theme `taskfest` there: hilling.it's roles, with the logo's green as the
 * brand. This writes each token's value into the stylesheets that use them, between the markers
 * `colours:light:start` and `colours:light:end` (and the same for dark), and
 * `colours.test.mjs` fails when a stylesheet holds anything else -- so a colour is changed in
 * guhilling/design, never here, and reaches TaskFest when Renovate moves the package's tag.
 *
 * Written into the stylesheets as plain values rather than read at runtime as design's
 * `--color-<role>` properties: the design-sync build reads App.css's values for its tokens, and
 * uses `data-theme` for the scheme, where design uses it for the theme (Gunnar, 2026-12-13).
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

/** The theme in @guhilling/design that TaskFest wears. */
export const THEME = 'taskfest'

/**
 * Where each of App.css's colour tokens comes from, in its order there: a role of the theme by
 * name, `{ palette: name }` for a palette colour where no role fits, or `{ light, dark }` where
 * the two schemes differ in that.
 */
export const APP = {
  bg: 'background',
  // The page itself: TaskFest's cards and popovers sit on it without a colour of their own.
  surface: 'background',
  'surface-raised': 'surface',
  border: 'border',
  text: 'text',
  'text-muted': 'text-muted',
  accent: 'accent',
  'accent-contrast': 'on-accent',
  // The logo's green as a decoration, the band along the top: 2.6:1 on white, so never text.
  brand: { palette: 'logo-green' },
  // The same green where it must be read: darker on white.
  'brand-strong': 'brand',
  danger: 'error',
  'importance-low': 'text-muted',
  'importance-medium': 'accent',
  // A dot, not text: the light red, brighter than the pale red errors take in dark.
  'importance-high': { light: 'error', dark: { palette: 'light-red' } },
  // A form field's edge is the muted text, as on hilling.it: the border grey is too faint.
  'field-edge': 'text-muted',
}

/** The same for the documentation site's `.github/scripts/site.css`. */
export const SITE = {
  bg: 'background',
  surface: 'surface',
  // Its lines -- under the header, above a heading, round a table -- are darker than the theme's
  // border, which is the surface's own grey and would vanish where they cross it.
  border: { light: { palette: 'mid-grey' }, dark: { palette: 'grey' } },
  text: 'text',
  muted: 'text-muted',
  accent: 'accent',
  'accent-soft': 'surface',
}

const SCHEMES = ['light', 'dark']

/**
 * Each token's value in one scheme, and where it came from (a role, or `palette <name>`).
 * Throws on a role the theme lacks or a colour the palette lacks, naming the token.
 */
export function tokens(sources, scheme, theme, palette) {
  const resolve = (token, source) => {
    if (typeof source === 'string') {
      const value = theme[scheme][source]
      if (value === undefined) throw new Error(`${token}: no role ${source} in the theme`)
      return { value, from: source }
    }
    if ('palette' in source) {
      const value = palette[source.palette]
      if (value === undefined) throw new Error(`${token}: no palette colour ${source.palette}`)
      return { value, from: `palette ${source.palette}` }
    }
    return resolve(token, source[scheme])
  }
  return Object.fromEntries(Object.entries(sources).map(([token, source]) =>
    [token, resolve(token, source)]))
}

/**
 * The stylesheet with the tokens written between its markers, in both schemes; at the start
 * marker's indentation, one declaration a line, its source in a comment. Throws unless each
 * marker is there exactly once.
 */
export function rewrite(css, sources, theme, palette) {
  return SCHEMES.reduce((text, scheme) => {
    const start = `/* colours:${scheme}:start`
    const end = `/* colours:${scheme}:end */`
    const pattern = new RegExp(`^([ \\t]*)(${escape(start)}[^\\n]*\\*/\\n)[\\s\\S]*?^[ \\t]*${escape(end)}`, 'gm')
    const found = [...text.matchAll(pattern)]
    if (found.length !== 1) {
      throw new Error(`the stylesheet needs ${start} ... ${end} once, not ${found.length} times`)
    }
    const [, indent, opening] = found[0]
    const lines = Object.entries(tokens(sources, scheme, theme, palette))
      .map(([token, { value, from }]) => `${indent}--${token}: ${value}; /* ${from} */\n`)
    return text.replace(pattern, () => `${indent}${opening}${lines.join('')}${indent}${end}`)
  }, css)
}

function escape(text) {
  return text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')
}

/** Rewrites App.css and site.css from the installed package. */
function main() {
  const require = createRequire(import.meta.url)
  const theme = require('@guhilling/design/themes.json')[THEME]
  const palette = require('@guhilling/design/palette.json')
  for (const [file, sources] of [['../src/App.css', APP], ['../../.github/scripts/site.css', SITE]]) {
    const path = new URL(file, import.meta.url)
    writeFileSync(path, rewrite(readFileSync(path, 'utf8'), sources, theme, palette))
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main()
