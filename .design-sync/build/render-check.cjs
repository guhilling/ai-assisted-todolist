// Renders each preview.html as the Design System page would (tokens.css, bundle.css, the libraries
// and bundle.js preloaded, data-theme set) and screenshots it in both themes. Exits non-zero when
// a card logs an error. Run with: node render-check.cjs <playwright module> <project dir> <shots dir>
const { chromium } = require(process.argv[2])
const fs = require('fs'), path = require('path')
const { pathToFileURL } = require('url')
const proj = process.argv[3], shots = process.argv[4]
let failed = 0
fs.mkdirSync(shots, { recursive: true })
;(async () => {
  const browser = await chromium.launch()
  const names = fs.readdirSync(path.join(proj, 'components')).filter((n) => fs.existsSync(path.join(proj, 'components', n, 'preview.html')))
  for (const name of names) {
    const src = fs.readFileSync(path.join(proj, 'components', name, 'preview.html'), 'utf8')
    const height = +(/height=(\d+)/.exec(src.split('\n')[0]) || [0, 300])[1]
    for (const theme of ['light', 'dark']) {
      const pre = `<link rel="stylesheet" href="../../tokens.css"><link rel="stylesheet" href="../bundle.css">` +
        `<script src="../lib/react.js"></script><script src="../lib/react-dom.js"></script><script src="../bundle.js"></script>`
      const html = src.replace(/^<!--.*-->\n/, '').replace('<html lang="en">', `<html lang="en" data-theme="${theme}">`).replace('<head>', '<head>' + pre)
      const file = path.join(proj, 'components', name, `_check-${theme}.html`)
      fs.writeFileSync(file, html)
      // The page is written into the project folder, which is published: it goes whatever fails.
      let page
      try {
        // The OS scheme follows the theme too, as it would for a viewer: the sign-in buttons' pictures follow it.
        page = await browser.newPage({ viewport: { width: 960, height }, colorScheme: theme })
        const errors = []
        page.on('pageerror', (e) => errors.push(e.message))
        page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
        await page.goto(pathToFileURL(file).href)
        await page.waitForTimeout(700)
        const text = (await page.evaluate(() => (document.getElementById('root') || document.body).innerText)).replace(/\s+/g, ' ').slice(0, 90)
        const full = await page.evaluate(() => document.documentElement.scrollHeight)
        await page.screenshot({ path: path.join(shots, `${name}-${theme}.png`), fullPage: true })
        if (errors.length) failed++
        console.log(`${name.padEnd(17)} ${theme.padEnd(5)} h=${full} ${errors.length ? 'ERR ' + errors.join(' | ').slice(0, 200) : 'ok'} :: ${text}`)
      } finally {
        try {
          if (page) await page.close()
        } finally {
          fs.unlinkSync(file)
        }
      }
    }
  }
  await browser.close()
  if (failed) {
    console.error(`${failed} card renders logged errors`)
    process.exitCode = 1
  }
})()
