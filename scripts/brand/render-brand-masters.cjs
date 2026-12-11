/**
 * Renders the BuildDog brand kit's vector art into the PNG masters the icon
 * generators read. The generators use Node built-ins only and cannot draw SVG,
 * so the drawing happens here, once, in Electron's Chromium, and the masters
 * are committed. Run it after changing any SVG under resources/brand/, then
 * run `npm run icons` (and `npm run brand:icons` in mobile/).
 *
 *   npm run brand:render        (electron scripts/brand/render-brand-masters.cjs)
 *
 * Inputs: resources/brand/kit/ is the brand kit as delivered, unedited. The
 * rest of resources/brand/ is derived from it (see each file's comment).
 * app-icon-stable.svg is the kit's stable icon with faint diagonal lines on its
 * tile, and app-icon-nightly.svg is the black hound on the website's lined
 * cream. In both, the hound is pressed into the tile. The two *-no-ink.svg
 * copies press it in with no ink, and are kept ready rather than packed.
 * app-icon-full-bleed.svg, app-icon-foreground.svg and
 * app-icon-background.svg are cut from the stable icon for the phone.
 * hound-nightly.svg and hound-nightly-ink.svg are the nightly build's mark in
 * the app, for a dark theme and for a light one.
 *
 * Each SVG is drawn onto a canvas through an <img>, centred and scaled to fit,
 * so alpha survives (a window capture would flatten it onto the window).
 */

'use strict'
const fs = require('fs')
const path = require('path')
const { app, BrowserWindow } = require('electron')

const root = path.join(__dirname, '..', '..')
const brand = path.join(root, 'resources', 'brand')
const masters = path.join(brand, 'masters')
const readme = path.join(root, 'docs', 'images', 'readme')

// [svg, png, width, height]. A non-square box fits the art inside it, centred.
const JOBS = [
  ['app-icon-stable.svg', path.join(masters, 'icon-stable-1024.png'), 1024, 1024],
  ['app-icon-nightly.svg', path.join(masters, 'icon-nightly-1024.png'), 1024, 1024],
  ['app-icon-stable-no-ink.svg', path.join(masters, 'icon-stable-no-ink-1024.png'), 1024, 1024],
  ['app-icon-nightly-no-ink.svg', path.join(masters, 'icon-nightly-no-ink-1024.png'), 1024, 1024],
  ['app-icon-full-bleed.svg', path.join(masters, 'icon-full-bleed-1024.png'), 1024, 1024],
  ['app-icon-foreground.svg', path.join(masters, 'icon-foreground-1024.png'), 1024, 1024],
  ['app-icon-background.svg', path.join(masters, 'icon-background-1024.png'), 1024, 1024],
  // The hound alone, centred in a square, for the in-app marks and splashes.
  ['kit/hound-color.svg', path.join(masters, 'hound-1024.png'), 1024, 1024],
  ['hound-nightly.svg', path.join(masters, 'hound-nightly-1024.png'), 1024, 1024],
  ['hound-nightly-ink.svg', path.join(masters, 'hound-nightly-ink-1024.png'), 1024, 1024],
  // The README's heading draws these at 64px high; 3x for sharp screens.
  ['kit/lockup-color-on-light.svg', path.join(readme, 'logo-light.png'), 1338, 192],
  ['kit/lockup-color-on-dark.svg', path.join(readme, 'logo-dark.png'), 1338, 192],
]

async function render(win, svgText, width, height) {
  const src = `data:image/svg+xml;base64,${Buffer.from(svgText).toString('base64')}`
  const dataUrl = await win.webContents.executeJavaScript(`(async () => {
    const img = new Image()
    img.src = ${JSON.stringify(src)}
    await img.decode()
    const W = ${width}, H = ${height}
    const k = Math.min(W / img.naturalWidth, H / img.naturalHeight)
    const w = img.naturalWidth * k, h = img.naturalHeight * k
    const c = document.createElement('canvas')
    c.width = W; c.height = H
    const g = c.getContext('2d')
    g.imageSmoothingQuality = 'high'
    g.drawImage(img, (W - w) / 2, (H - h) / 2, w, h)
    return c.toDataURL('image/png')
  })()`)
  return Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64')
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, webPreferences: { offscreen: true } })
  await win.loadURL('about:blank')
  try {
    for (const [svg, out, width, height] of JOBS) {
      const png = await render(win, fs.readFileSync(path.join(brand, svg), 'utf8'), width, height)
      fs.mkdirSync(path.dirname(out), { recursive: true })
      fs.writeFileSync(out, png)
      process.stdout.write(`  ✓ ${path.relative(root, out)}  (${width}×${height})\n`)
    }
  } catch (error) {
    process.stderr.write(`${error && error.stack ? error.stack : error}\n`)
    process.exitCode = 1
  }
  app.quit()
})
