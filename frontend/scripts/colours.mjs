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
import { readFileSync, realpathSync, writeFileSync } from 'node:fs'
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
const COLOUR = /^#[0-9a-f]{6}$/i

/** The theme TaskFest wears, out of design's themes.json; throws when the package has none. */
export function themeOf(themes) {
  if (!Object.hasOwn(themes, THEME)) throw new Error(`@guhilling/design has no theme ${THEME}`)
  return themes[THEME]
}

/**
 * Each token's value in one scheme, and where it came from (a role, or `palette <name>`).
 * Throws, naming the token, on a role the theme lacks, a colour the palette lacks, a source
 * without this scheme, or a value that is no colour.
 */
export function tokens(sources, scheme, theme, palette) {
  const colour = (token, from, table, name) => {
    const value = table && Object.hasOwn(table, name) ? table[name] : undefined
    if (value === undefined) throw new Error(`${token}: no ${from} ${name}`)
    if (!COLOUR.test(value)) throw new Error(`${token}: ${from} ${name} is ${value}, no colour`)
    return value
  }
  const resolve = (token, source) => {
    if (typeof source === 'string') {
      return { value: colour(token, `role in the ${scheme} theme:`, theme[scheme], source), from: source }
    }
    if (source && Object.hasOwn(source, 'palette')) {
      return { value: colour(token, 'palette colour', palette, source.palette),
               from: `palette ${source.palette}` }
    }
    if (!source || !Object.hasOwn(source, scheme)) throw new Error(`${token}: no source for ${scheme}`)
    return resolve(token, source[scheme])
  }
  return Object.fromEntries(Object.entries(sources).map(([token, source]) =>
    [token, resolve(token, source)]))
}

/**
 * The stylesheet with the tokens written between its markers, in both schemes; at the start
 * marker's indentation and with its line ending, one declaration a line, its source in a
 * comment. Throws unless each marker is there exactly once.
 */
export function rewrite(css, sources, theme, palette) {
  return SCHEMES.reduce((text, scheme) => {
    const start = `/* colours:${scheme}:start`
    const end = `/* colours:${scheme}:end`
    const pattern = new RegExp(
      `^([ \\t]*)${escape(start)}[^\\r\\n]*\\*/(\\r?\\n)[\\s\\S]*?^[ \\t]*${escape(end)}[^\\r\\n]*\\*/`, 'gm')
    // Each marker on its own, not only the blocks they make: a stray end marker inside the block
    // would otherwise end it early and leave the old values after it.
    const counts = [start, end].map((marker) => text.split(marker).length - 1)
    const found = [...text.matchAll(pattern)]
    if (counts.some((count) => count !== 1) || found.length !== 1) {
      throw new Error(`the stylesheet needs ${start} ... ${end} once, not ${counts.join(' and ')} times`)
    }
    const [block, indent, newline] = found[0]
    const opening = block.slice(0, block.indexOf(newline) + newline.length)
    const closing = block.slice(block.lastIndexOf(newline) + newline.length)
    const lines = Object.entries(tokens(sources, scheme, theme, palette))
      .map(([token, { value, from }]) => `${indent}--${token}: ${value}; /* ${from} */${newline}`)
    const at = found[0].index
    return text.slice(0, at) + opening + lines.join('') + closing + text.slice(at + block.length)
  }, css)
}

function escape(text) {
  return text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')
}

/** Rewrites App.css and site.css from the installed package. */
function main() {
  const require = createRequire(import.meta.url)
  const theme = themeOf(require('@guhilling/design/themes.json'))
  const palette = require('@guhilling/design/palette.json')
  for (const [file, sources] of [['../src/App.css', APP], ['../../.github/scripts/site.css', SITE]]) {
    const path = new URL(file, import.meta.url)
    writeFileSync(path, rewrite(readFileSync(path, 'utf8'), sources, theme, palette))
  }
}

// Run as a script, not imported by the test; compared as real paths, since node resolves a
// symlink in import.meta.url but not in argv.
if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  main()
}
