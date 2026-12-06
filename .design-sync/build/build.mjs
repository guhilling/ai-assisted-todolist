// Builds the Design System artifact's scripts from the repository's own library build:
// components/lib/react.js, components/lib/react-dom.js, components/bundle.js and one compiled
// preview script per component (written to previews/<Name>.js, which generate.py inlines into
// preview.html). Run with: node build.mjs <frontend dir> <previews dir> <components.json> <out dir>,
// after `npm run build:ds`; sync.sh does both.
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const [frontend, previewsDir, componentsFile, out] = process.argv.slice(2)
// rolldown is vite's bundler, so it is resolved from where vite is: frontend has no dependency of its own on it.
const fromVite = createRequire(createRequire(path.join(frontend, 'package.json')).resolve('vite'))
const { rolldown } = await import(pathToFileURL(fromVite.resolve('rolldown')).href)
const nm = (p) => path.join(frontend, 'node_modules', p)
const tmp = path.join(out, '.entries')
fs.mkdirSync(tmp, { recursive: true })
fs.mkdirSync(path.join(out, 'project/components/lib'), { recursive: true })
fs.mkdirSync(path.join(out, 'previews'), { recursive: true })

const define = { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{}' }

// react and react/jsx-runtime resolve to the page's globals; 'frontend' to the bundle's.
const JSX_SHIM = `
var R = window.React;
function np(p, k) { var o = {}; for (var x in p) if (x !== 'children') o[x] = p[x]; if (k !== undefined) o.key = k; return o; }
function jsx(t, p, k) { var c = p && p.children; return c === undefined ? R.createElement(t, np(p, k)) : R.createElement(t, np(p, k), c); }
function jsxs(t, p, k) { return R.createElement.apply(R, [t, np(p, k)].concat(p.children)); }
module.exports = { jsx: jsx, jsxs: jsxs, jsxDEV: function (t, p, k, s) { return (s ? jsxs : jsx)(t, p, k) }, Fragment: R.Fragment };
`
function globals(map) {
  return {
    name: 'globals',
    resolveId(id) { return id in map ? '\0g:' + id : null },
    load(id) { return id.startsWith('\0g:') ? map[id.slice(3)] : null },
  }
}
const REACT = 'module.exports = window.React;'
const DOM = 'module.exports = window.ReactDOM;'

async function build(input, file, name, plugins, banner = '') {
  const bundle = await rolldown({ input, plugins, transform: { define, jsx: 'react-jsx' }, logLevel: 'warn' })
  await bundle.write({ file, format: 'iife', name: name || '__dsScript', minify: true, exports: 'named' })
  await bundle.close()
  let text = fs.readFileSync(file, 'utf8')
  if (banner) fs.writeFileSync(file, (text = banner + '\n' + text))
  for (const bad of ['</script', '<!--']) {
    if (text.toLowerCase().includes(bad)) throw new Error(`${file} holds ${bad}`)
  }
}

// React 19 ships no UMD build, so the two globals are built from the installed packages.
fs.writeFileSync(path.join(tmp, 'react.js'), `import * as R from ${JSON.stringify(nm('react/index.js'))}; window.React = R.default || R;\nexport const loaded = true;`)
await build(path.join(tmp, 'react.js'), path.join(out, 'project/components/lib/react.js'), undefined, [])
fs.writeFileSync(
  path.join(tmp, 'react-dom.js'),
  `import * as D from ${JSON.stringify(nm('react-dom/index.js'))};
import * as C from ${JSON.stringify(nm('react-dom/client.js'))};
var d = D.default || D, c = C.default || C;
window.ReactDOM = Object.assign({}, d, { createRoot: c.createRoot, hydrateRoot: c.hydrateRoot });\nexport const loaded = true;`,
)
await build(path.join(tmp, 'react-dom.js'), path.join(out, 'project/components/lib/react-dom.js'), undefined, [globals({ react: REACT })])

// The library, as one classic script assigning window.TodoBoard.
const names = Object.values(JSON.parse(fs.readFileSync(componentsFile, 'utf8')).groups).flat()
const header = `/* @ds-bundle: ${JSON.stringify({ format: 4, namespace: 'TodoBoard', components: [...names].sort().map((name) => ({ name })) })} */`
await build(path.join(frontend, 'dist-ds/index.js'), path.join(out, 'project/components/bundle.js'), 'TodoBoard',
  [globals({ react: REACT, 'react/jsx-runtime': JSX_SHIM, 'react-dom': DOM })], header)

// Each component's stories, mounted into labelled cells by mount.js.
const mount = path.join(path.dirname(fileURLToPath(import.meta.url)), 'mount.js')
for (const name of names) {
  const story = path.join(previewsDir, `${name}.tsx`)
  if (!fs.existsSync(story)) throw new Error(`${name} has no stories: ${story}`)
  const entry = path.join(tmp, `${name}.entry.js`)
  // The stories in the order they are written: the bundled namespace lists its keys sorted.
  const order = [...fs.readFileSync(story, 'utf8').matchAll(/^export function ([A-Z]\w*)/gm)].map((m) => m[1])
  fs.writeFileSync(entry, `import * as S from ${JSON.stringify(story)};\nimport m from ${JSON.stringify(mount)};\nm(S, ${JSON.stringify(order)});\nexport const loaded = true;\n`)
  await build(entry, path.join(out, 'previews', `${name}.js`), undefined,
    [globals({ react: REACT, 'react/jsx-runtime': JSX_SHIM, 'react-dom': DOM, frontend: 'module.exports = window.TodoBoard;' })])
}
fs.rmSync(tmp, { recursive: true })
console.log('built')
