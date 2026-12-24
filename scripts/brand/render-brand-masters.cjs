/**
 * Renders the BuildDog brand kit's vector art into the PNG masters the icon
 * generators read. The generators use Node built-ins only and cannot draw SVG,
 * so the drawing happens here, once, in Electron's Chromium, and the masters
 * are committed. Run it after changing any SVG under resources/brand/, then
 * run `npm run icons` (and `npm run brand:icons` in mobile/).
 *
 *   npm run brand:render        (electron scripts/brand/render-brand-masters.cjs)
 *
 * Inputs: resources/brand/kit/ is the brand kit: the mark in orange and in one
 * colour for a light and for a dark ground, the lockups, the wordmark and the
 * two app icons. The mark is flat: three blocks and two eyes, with no gradient
 * and no bevel. The three app-icon-*.svg files beside the kit are the stable
 * icon cut up for the phone (see each file's comment), and menu-bar-hound.svg
 * is the one-colour mark redrawn for the macOS menu bar.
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
  ['kit/stable-app-icon.svg', path.join(masters, 'icon-stable-1024.png'), 1024, 1024],
  ['kit/nightly-app-icon.svg', path.join(masters, 'icon-nightly-1024.png'), 1024, 1024],
  ['app-icon-full-bleed.svg', path.join(masters, 'icon-full-bleed-1024.png'), 1024, 1024],
  ['app-icon-foreground.svg', path.join(masters, 'icon-foreground-1024.png'), 1024, 1024],
  ['app-icon-background.svg', path.join(masters, 'icon-background-1024.png'), 1024, 1024],
  // The mark alone, centred in a square, for the in-app marks and splashes.
  ['kit/hound-color.svg', path.join(masters, 'hound-1024.png'), 1024, 1024],
  ['kit/hound-mono-on-dark.svg', path.join(masters, 'hound-nightly-1024.png'), 1024, 1024],
  ['kit/hound-mono-on-light.svg', path.join(masters, 'hound-nightly-ink-1024.png'), 1024, 1024],
  // The mark for the macOS menu bar, with its gaps opened up for that size.
  ['menu-bar-hound.svg', path.join(masters, 'menu-bar-hound-1024.png'), 1024, 1024],
  // The README's heading draws these at 64px high; 3x for sharp screens.
  ['kit/lockup-color-on-light.svg', path.join(readme, 'logo-light.png'), 1237, 192],
  ['kit/lockup-color-on-dark.svg', path.join(readme, 'logo-dark.png'), 1237, 192],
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
