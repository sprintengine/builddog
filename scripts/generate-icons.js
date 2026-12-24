#!/usr/bin/env node
/**
 * Generates app icon files for electron-builder using only Node.js built-ins.
 *
 * The icons are the BuildDog brand's: the orange mark on a charcoal tile for
 * stable, and the ink mark on a cream tile for nightly. Both are flat. The art is vector (resources/brand/), which this script
 * cannot draw, so
 * scripts/brand/render-brand-masters.cjs renders it once into the 1024px PNG
 * masters in resources/brand/masters/, and everything here is derived from
 * those. Changing the icon is changing the SVG, running `npm run brand:render`,
 * then this script.
 *
 * The kit's icons carry their own tile, corner and margin (the macOS grid), so
 * they are packed as drawn. Sizes are area-averaged down from the 1024 master
 * in PREMULTIPLIED alpha, so the corner edges stay clean instead of
 * dark-fringed at 16px.
 *
 * Output: resources/icon.png (512px), resources/icon.ico (16…256px),
 *         resources/icon.icns (16…1024px), and the same three again as
 *         resources/icon-nightly.*, and resources/menuBarTemplate.png with its
 *         @2x for the macOS menu bar. Also the masters the phone's icons are cut
 *         from, and the hound the in-app marks draw (see the outputs listed
 *         under Main).
 */

'use strict'
const fs = require('fs')
const path = require('path')
const { decodePNG, encodePNG } = require('./brand/png')

// ── PNG ───────────────────────────────────────────────────────────────────────
function buildPNG(size, getPixel) {
  const rgba = Buffer.allocUnsafe(size * size * 4)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const o = (y * size + x) * 4
      const [r, g, b, a] = getPixel(x, y, size)
      rgba[o] = r
      rgba[o + 1] = g
      rgba[o + 2] = b
      rgba[o + 3] = a
    }
  }
  return encodePNG(size, size, rgba, { channels: 4 })
}

// A square master as straight RGBA, whatever channels the PNG was saved with.
function readMaster(file) {
  const { width, height, bpp, pixels } = decodePNG(fs.readFileSync(file))
  if (width !== height) throw new Error(`${file} must be square, got ${width}x${height}`)
  const rgba = Buffer.alloc(width * width * 4)
  for (let i = 0; i < width * width; i++) {
    for (let c = 0; c < 3; c++) rgba[i * 4 + c] = pixels[i * bpp + c]
    rgba[i * 4 + 3] = bpp === 4 ? pixels[i * bpp + 3] : 255
  }
  return { size: width, rgba }
}

// The master as RGB, for outputs that must have no alpha channel (the iOS icon
// is cut from it, and App Store Connect rejects an icon with transparency).
function opaqueRGB(master, file) {
  const { size, rgba } = master
  const rgb = Buffer.alloc(size * size * 3)
  for (let i = 0; i < size * size; i++) {
    if (rgba[i * 4 + 3] !== 255) throw new Error(`${file} must be opaque to its edges`)
    rgba.copy(rgb, i * 3, i * 4, i * 4 + 3)
  }
  return encodePNG(size, size, rgb, { channels: 3, filter: 'adaptive' })
}

// ── Resampling ────────────────────────────────────────────────────────────────
// Area-average down to `size`, in premultiplied alpha. Handles sizes that do
// not divide the master evenly (24, 48) by weighting partial source pixels.
function resample(master, size) {
  const { size: n, rgba } = master
  const scale = n / size
  return buildPNG(size, (x, y) => {
    const x0 = x * scale,
      x1 = (x + 1) * scale
    const y0 = y * scale,
      y1 = (y + 1) * scale
    let sr = 0,
      sg = 0,
      sb = 0,
      sa = 0,
      sw = 0
    for (let sy = Math.floor(y0); sy < Math.ceil(y1); sy++) {
      const wy = Math.min(y1, sy + 1) - Math.max(y0, sy)
      for (let sx = Math.floor(x0); sx < Math.ceil(x1); sx++) {
        const wx = Math.min(x1, sx + 1) - Math.max(x0, sx)
        const w = wx * wy
        if (w <= 0) continue
        const o = (sy * n + sx) * 4
        const af = (rgba[o + 3] / 255) * w
        sr += rgba[o] * af
        sg += rgba[o + 1] * af
        sb += rgba[o + 2] * af
        sa += af
        sw += w
      }
    }
    if (sa <= 0) return [0, 0, 0, 0]
    return [Math.round(sr / sa), Math.round(sg / sa), Math.round(sb / sa), Math.round((sa / sw) * 255)]
  })
}

// ── ICO format (PNG-inside-ICO, Vista+) ──────────────────────────────────────
function buildICO(images) {
  const count = images.length
  const entryBytes = 16
  const dataStart = 6 + count * entryBytes

  const header = Buffer.allocUnsafe(6)
  header.writeUInt16LE(0, 0)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(count, 4)

  const parts = [header]
  let offset = dataStart
  for (const { size, png } of images) {
    const e = Buffer.allocUnsafe(entryBytes)
    e[0] = size >= 256 ? 0 : size
    e[1] = size >= 256 ? 0 : size
    e[2] = 0
    e[3] = 0
    e.writeUInt16LE(1, 4)
    e.writeUInt16LE(32, 6)
    e.writeUInt32LE(png.length, 8)
    e.writeUInt32LE(offset, 12)
    parts.push(e)
    offset += png.length
  }
  for (const { png } of images) parts.push(png)
  return Buffer.concat(parts)
}

// ── ICNS format ───────────────────────────────────────────────────────────────
function buildICNS(icons) {
  const chunks = icons.map(({ ostype, png }) => {
    const t = Buffer.from(ostype, 'ascii')
    const l = Buffer.allocUnsafe(4)
    l.writeUInt32BE(8 + png.length, 0)
    return Buffer.concat([t, l, png])
  })
  const body = Buffer.concat(chunks)
  const magic = Buffer.from('icns', 'ascii')
  const fileLen = Buffer.allocUnsafe(4)
  fileLen.writeUInt32BE(8 + body.length, 0)
  return Buffer.concat([magic, fileLen, body])
}

// ── Main ──────────────────────────────────────────────────────────────────────
const root = path.join(__dirname, '..')
const outDir = path.join(root, 'resources')
const masters = path.join(outDir, 'brand', 'masters')
const MASTER = {
  stable: path.join(masters, 'icon-stable-1024.png'),
  nightly: path.join(masters, 'icon-nightly-1024.png'),
  fullBleed: path.join(masters, 'icon-full-bleed-1024.png'),
  foreground: path.join(masters, 'icon-foreground-1024.png'),
  background: path.join(masters, 'icon-background-1024.png'),
  hound: path.join(masters, 'hound-1024.png'),
  houndNightly: path.join(masters, 'hound-nightly-1024.png'),
  houndNightlyInk: path.join(masters, 'hound-nightly-ink-1024.png'),
  menuBar: path.join(masters, 'menu-bar-hound-1024.png'),
}
const phoneBrand = path.join(root, 'mobile', 'scripts', 'brand')
// The phone's icons are cut from these (mobile/scripts/generate-brand-icons.mjs):
// the stable icon full bleed, for the launchers that round it themselves, and
// the hound alone and the tile alone, for Android's adaptive foreground
// and background.
const phoneMasters = [
  { from: MASTER.fullBleed, to: path.join(phoneBrand, 'build-dog-card-1024.png'), opaque: true },
  { from: MASTER.foreground, to: path.join(phoneBrand, 'build-dog-foreground-1024.png') },
  { from: MASTER.background, to: path.join(phoneBrand, 'build-dog-background-1024.png'), opaque: true },
  { from: MASTER.hound, to: path.join(phoneBrand, 'build-dog-hound-1024.png') },
]
// The hound at the sizes the apps draw it: the desktop's rail and chips
// (one file, the browser scales it down) and the phone's header, at 1x–3x.
const figureOutputs = [
  { file: path.join(root, 'src', 'renderer', 'src', 'assets', 'brand', 'build-dog-figure.png'), size: 128 },
  { file: path.join(root, 'mobile', 'src', 'assets', 'brand', 'build-dog-figure.png'), size: 28 },
  { file: path.join(root, 'mobile', 'src', 'assets', 'brand', 'build-dog-figure@2x.png'), size: 56 },
  { file: path.join(root, 'mobile', 'src', 'assets', 'brand', 'build-dog-figure@3x.png'), size: 84 },
]
fs.mkdirSync(outDir, { recursive: true })

// One ladder: `<name>.png` (512, Linux and the tray), `<name>.ico` (Windows,
// PNG-compressed entries; 256 is the format ceiling) and `<name>.icns` (macOS,
// the full modern ladder up to 1024 so Retina/Finder never upscales).
function writeIconSet(master, name) {
  const png = {}
  for (const s of [16, 24, 32, 48, 64, 128, 256, 512, 1024]) {
    png[s] = resample(master, s)
  }

  fs.writeFileSync(path.join(outDir, `${name}.png`), png[512])
  process.stdout.write(`  ✓ resources/${name}.png  (512×512)\n`)

  fs.writeFileSync(
    path.join(outDir, `${name}.ico`),
    buildICO([
      { size: 16, png: png[16] },
      { size: 24, png: png[24] },
      { size: 32, png: png[32] },
      { size: 48, png: png[48] },
      { size: 64, png: png[64] },
      { size: 128, png: png[128] },
      { size: 256, png: png[256] },
    ]),
  )
  process.stdout.write(`  ✓ resources/${name}.ico  (16, 24, 32, 48, 64, 128, 256px)\n`)

  fs.writeFileSync(
    path.join(outDir, `${name}.icns`),
    buildICNS([
      { ostype: 'icp4', png: png[16] },
      { ostype: 'icp5', png: png[32] },
      { ostype: 'icp6', png: png[64] },
      { ostype: 'ic07', png: png[128] },
      { ostype: 'ic08', png: png[256] },
      { ostype: 'ic09', png: png[512] },
      { ostype: 'ic10', png: png[1024] },
    ]),
  )
  process.stdout.write(`  ✓ resources/${name}.icns  (16, 32, 64, 128, 256, 512, 1024px)\n`)
}

process.stdout.write(`Generating icons from ${path.relative(root, masters)}…\n`)
writeIconSet(readMaster(MASTER.stable), 'icon')
// The nightly channel's set. The release workflow puts it in place of the
// stable set before it packages a nightly (scripts/release/use-channel-icons.mjs).
writeIconSet(readMaster(MASTER.nightly), 'icon-nightly')
for (const { from, to, opaque } of phoneMasters) {
  fs.mkdirSync(path.dirname(to), { recursive: true })
  fs.writeFileSync(to, opaque ? opaqueRGB(readMaster(from), from) : fs.readFileSync(from))
  process.stdout.write(`  ✓ ${path.relative(root, to)}  (from ${path.basename(from)}${opaque ? ', no alpha' : ''})\n`)
}
const hound = readMaster(MASTER.hound)
for (const { file, size } of figureOutputs) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, resample(hound, size))
  process.stdout.write(`  ✓ ${path.relative(root, file)}  (${size}×${size})\n`)
}
// The nightly build's mark: the hound in white for a dark theme and in ink for
// a light one. Only the desktop has a nightly channel.
for (const [master, name] of [
  [MASTER.houndNightly, 'build-dog-figure-nightly.png'],
  [MASTER.houndNightlyInk, 'build-dog-figure-nightly-ink.png'],
]) {
  const file = path.join(root, 'src', 'renderer', 'src', 'assets', 'brand', name)
  fs.writeFileSync(file, resample(readMaster(master), 128))
  process.stdout.write(`  ✓ ${path.relative(root, file)}  (128×128)\n`)
}

// The macOS menu bar's icon, 18 points square. macOS reads "Template" at the end
// of the name as a template image, and "@2x" as the one for a Retina display.
for (const [name, size] of [
  ['menuBarTemplate.png', 18],
  ['menuBarTemplate@2x.png', 36],
]) {
  fs.writeFileSync(path.join(outDir, name), resample(readMaster(MASTER.menuBar), size))
  process.stdout.write(`  ✓ resources/${name}  (${size}×${size})\n`)
}

process.stdout.write('Done.\n')
