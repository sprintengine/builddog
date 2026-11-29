#!/usr/bin/env node
/**
 * Generates app icon files for electron-builder using only Node.js built-ins.
 *
 * Renders the Build Dog icon: the pixel-art dog at its laptop, on the app's dark
 * card. The art is `resources/brand/build-dog.png`, committed as it was drawn;
 * everything else is derived from it here, so changing the icon is replacing
 * that file (and re-measuring ART_DOG_BOX) and running this script.
 *
 * The art is laid onto the card (see artCoverage), the card is cut to the
 * icon's rounded square with real transparency outside it — or macOS shows a
 * square in the Dock — and sizes are area-averaged down from the 1024 master
 * in PREMULTIPLIED alpha, so the corner edges stay clean instead of
 * dark-fringed at 16px.
 *
 * Output: resources/icon.png (512px), resources/icon.ico (16…256px),
 *         resources/icon.icns (16…1024px), and the same three again as
 *         resources/icon-nightly.* — the dog on a night sky, for the nightly
 *         channel (see buildNightlyMaster). Also the full-bleed master the
 *         phone's icons are cut from, and the cut-out figure the in-app marks
 *         draw (see the outputs listed under Main).
 */

'use strict'
const fs = require('fs')
const path = require('path')
const { decodePNG, encodePNG } = require('./brand/png')
const { renderNightSky } = require('./brand/night-sky')

// ── PNG ───────────────────────────────────────────────────────────────────────
// Unfiltered rows at zlib level 6, which is what this script has always
// written, so regenerating the stable ladder leaves its bytes alone. (Per-row
// filtering was tried for the nightly ladder and came out larger: the area
// averaging leaves no row-to-row regularity for a filter to find.)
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

// ── Geometry ──────────────────────────────────────────────────────────────────
function inRoundedRect(x, y, x1, y1, x2, y2, r) {
  if (x < x1 || x > x2 || y < y1 || y > y2) return false
  const corners = [
    [x < x1 + r && y < y1 + r, x1 + r, y1 + r],
    [x > x2 - r && y < y1 + r, x2 - r, y1 + r],
    [x < x1 + r && y > y2 - r, x1 + r, y2 - r],
    [x > x2 - r && y > y2 - r, x2 - r, y2 - r],
  ]
  for (const [inCorner, cx, cy] of corners) {
    if (inCorner) return (x - cx) ** 2 + (y - cy) ** 2 <= r * r
  }
  return true
}

// ── Master: the dog on the app's card ───────────────────────────────────────
// The art is a 1254 square, white and grey pixel strokes on a near-black ground
// that is not quite the card's colour. It is cropped around the dog, scaled so
// the dog spans OCCUPANCY of the icon's width (the share the old lettered mark
// took, a little more because the dog is a busier figure), and re-laid onto
// the card: each pixel's brightness above the art's own ground becomes the
// share of paper ink over the card. That keeps the strokes' greys and leaves
// no seam where the art's ground met the card.
const CARD = [0x0c, 0x0c, 0x10] // ref ink-900, the card the old mark stood on
const PAPER_INK = [0xec, 0xec, 0xec] // paper-100
const RADIUS_RATIO = 236 / 1024 // the icon's corner, unchanged by the rebrand
const SS = 4 // coverage supersampling
const MASTER_SIZE = 1024
// Where the dog sits in the art: its ink's bounding box, from the ear tips to
// the desk line, measured once. Moving the art means measuring this again.
const ART_DOG_BOX = { x0: 213, x1: 1041, y0: 242, y1: 998 }
const OCCUPANCY = 0.7
// The art's ground (it wanders up to 11, so 12 clamps all of it to the card)
// and its brightest ink, as brightness (the largest channel).
const ART_GROUND = 12
const ART_INK = 240

// Brightness of the art, area-averaged into a MASTER_SIZE square cut from the
// art around the dog. Partial source pixels are weighted, as in `resample`.
function artCoverage(art) {
  const { width, bpp, pixels } = art
  const box = ART_DOG_BOX
  const side = (box.x1 - box.x0) / OCCUPANCY
  const left = (box.x0 + box.x1) / 2 - side / 2
  const top = (box.y0 + box.y1) / 2 - side / 2
  const scale = side / MASTER_SIZE
  const bright = (sx, sy) => {
    if (sx < 0 || sy < 0 || sx >= width || sy >= width) return ART_GROUND
    const i = (sy * width + sx) * bpp
    return Math.max(pixels[i], pixels[i + 1], pixels[i + 2])
  }
  const cov = new Float32Array(MASTER_SIZE * MASTER_SIZE)
  for (let y = 0; y < MASTER_SIZE; y++) {
    const y0 = top + y * scale
    const y1 = y0 + scale
    for (let x = 0; x < MASTER_SIZE; x++) {
      const x0 = left + x * scale
      const x1 = x0 + scale
      let sum = 0
      let weight = 0
      for (let sy = Math.floor(y0); sy < Math.ceil(y1); sy++) {
        const wy = Math.min(y1, sy + 1) - Math.max(y0, sy)
        for (let sx = Math.floor(x0); sx < Math.ceil(x1); sx++) {
          const w = (Math.min(x1, sx + 1) - Math.max(x0, sx)) * wy
          if (w <= 0) continue
          sum += bright(sx, sy) * w
          weight += w
        }
      }
      const v = (sum / weight - ART_GROUND) / (ART_INK - ART_GROUND)
      cov[y * MASTER_SIZE + x] = Math.min(1, Math.max(0, v))
    }
  }
  return cov
}

// The dog laid on the card, as a full-bleed RGB square: what the phone's icons
// are cut from (the iOS icon wants exactly this, iOS cuts its own corners).
function cardPixels(cov) {
  const n = MASTER_SIZE
  const rgb = Buffer.alloc(n * n * 3)
  for (let i = 0; i < n * n; i++) {
    for (let c = 0; c < 3; c++) rgb[i * 3 + c] = Math.round(CARD[c] + cov[i] * (PAPER_INK[c] - CARD[c]))
  }
  return rgb
}

// The card cut to the icon's rounded square: fully-inside pixels keep the
// master's colour, boundary pixels take the card colour at partial alpha, and
// outside goes fully transparent.
function buildMaster(rgb) {
  const n = MASTER_SIZE
  const r = RADIUS_RATIO * n
  const rgba = Buffer.alloc(n * n * 4)
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      let covered = 0
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          if (inRoundedRect(x + (sx + 0.5) / SS, y + (sy + 0.5) / SS, 0, 0, n, n, r)) covered++
        }
      }
      if (covered === 0) continue
      const o = (y * n + x) * 4
      const full = covered === SS * SS
      for (let c = 0; c < 3; c++) rgba[o + c] = full ? rgb[(y * n + x) * 3 + c] : CARD[c]
      rgba[o + 3] = Math.round((covered / (SS * SS)) * 255)
    }
  }
  return { size: n, rgba }
}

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

// ── Nightly: the same dog on a night sky ─────────────────────────────────────
// A nightly build updates itself several times a day and can sit on the same
// machine as a stable one, so it is worth telling apart in the Dock or the
// taskbar at a glance. The dog, the silhouette and the icon grid are the stable
// icon's, untouched; only the card's ground changes, from the flat ink card to
// the night sky the nightly splash opens on (scripts/brand/night-sky.js).
//
// The dog is drawn in light strokes over a dark body, and the body is the
// card's own colour, so the sky cannot simply replace every card pixel: it
// would show through the dog's black fur and the laptop's screen. The sky goes
// only outside the dog's silhouette: its ink closed with a disc of
// SILHOUETTE_CLOSE pixels (enough to bridge the gaps between strands of fur)
// and with its holes filled.
const SILHOUETTE_INK = 0.4 // coverage above which a pixel is the dog's ink
const SILHOUETTE_CLOSE = 40

// Squared Euclidean distance from every pixel to the nearest `seed` pixel:
// the separable lower-envelope transform, one pass over columns, one over rows.
function squaredDistance(seed, n) {
  const INF = 1e20
  const d = new Float64Array(n * n)
  for (let i = 0; i < n * n; i++) d[i] = seed[i] ? 0 : INF
  const f = new Float64Array(n)
  const out = new Float64Array(n)
  const v = new Int32Array(n)
  const z = new Float64Array(n + 1)
  const pass = (get, set) => {
    for (let q = 0; q < n; q++) f[q] = get(q)
    let k = 0
    v[0] = 0
    z[0] = -INF
    z[1] = INF
    for (let q = 1; q < n; q++) {
      let s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k])
      while (s <= z[k]) {
        k--
        s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k])
      }
      k++
      v[k] = q
      z[k] = s
      z[k + 1] = INF
    }
    k = 0
    for (let q = 0; q < n; q++) {
      while (z[k + 1] < q) k++
      out[q] = (q - v[k]) ** 2 + f[v[k]]
    }
    for (let q = 0; q < n; q++) set(q, out[q])
  }
  for (let x = 0; x < n; x++)
    pass(
      (q) => d[q * n + x],
      (q, val) => (d[q * n + x] = val),
    )
  for (let y = 0; y < n; y++)
    pass(
      (q) => d[y * n + q],
      (q, val) => (d[y * n + q] = val),
    )
  return d
}

function dogSilhouette(cov) {
  const n = MASTER_SIZE
  const r2 = SILHOUETTE_CLOSE * SILHOUETTE_CLOSE
  const ink = new Uint8Array(n * n)
  for (let i = 0; i < n * n; i++) ink[i] = cov[i] > SILHOUETTE_INK ? 1 : 0
  // Closing: dilate (within r of ink), then erode (farther than r from outside).
  const toInk = squaredDistance(ink, n)
  const outside = new Uint8Array(n * n)
  for (let i = 0; i < n * n; i++) outside[i] = toInk[i] > r2 ? 1 : 0
  const toOutside = squaredDistance(outside, n)
  const body = new Uint8Array(n * n)
  for (let i = 0; i < n * n; i++) body[i] = ink[i] || toOutside[i] > r2 ? 1 : 0
  // Fill holes: whatever the canvas edge cannot reach without crossing the body.
  const reached = new Uint8Array(n * n)
  const stack = []
  for (let i = 0; i < n; i++) stack.push(i, (n - 1) * n + i, i * n, i * n + n - 1)
  while (stack.length) {
    const i = stack.pop()
    if (reached[i] || body[i]) continue
    reached[i] = 1
    const x = i % n
    if (x > 0) stack.push(i - 1)
    if (x < n - 1) stack.push(i + 1)
    if (i >= n) stack.push(i - n)
    if (i < n * n - n) stack.push(i + n)
  }
  return reached
}

function buildNightlyMaster(master, outsideDog) {
  const { size: n, rgba } = master
  // Fewer, larger stars than the splash plate: at 1024 they are a sky, and the
  // brightest still leave a point at the Dock's 128px.
  const sky = renderNightSky({ width: n, height: n, quietCentre: false, starCount: 320, starScale: 4.5 })
  const out = Buffer.from(rgba)
  for (let i = 0; i < n * n; i++) {
    const o = i * 4
    if (out[o + 3] === 0 || !outsideDog[i]) continue
    // Outside the dog the pixel is card plus a trace of stray ink, if any; the
    // sky takes the card's place under that trace.
    const s = i * 3
    for (let c = 0; c < 3; c++) {
      out[o + c] = Math.max(0, Math.min(255, out[o + c] + sky[s + c] - CARD[c]))
    }
  }
  return { size: n, rgba: out }
}

// ── The figure: the dog alone, for marks inside the apps ─────────────────────
// The in-app marks stand the dog on whatever ground they sit on (the rail's
// canvas, the nightly tile, a list row), the way the old lettered mark stood
// its letters there, so they want the dog without its card: the card's pixels
// inside the silhouette, transparent outside, cropped square around the dog.
function buildFigure(card, outsideDog) {
  const n = MASTER_SIZE
  let x0 = n,
    y0 = n,
    x1 = 0,
    y1 = 0
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      if (outsideDog[y * n + x]) continue
      x0 = Math.min(x0, x)
      x1 = Math.max(x1, x)
      y0 = Math.min(y0, y)
      y1 = Math.max(y1, y)
    }
  }
  const side = Math.max(x1 - x0, y1 - y0) + 1
  const left = Math.round((x0 + x1 + 1 - side) / 2)
  const top = Math.round((y0 + y1 + 1 - side) / 2)
  const rgba = Buffer.alloc(side * side * 4)
  for (let y = 0; y < side; y++) {
    for (let x = 0; x < side; x++) {
      const sx = left + x
      const sy = top + y
      if (sx < 0 || sy < 0 || sx >= n || sy >= n || outsideDog[sy * n + sx]) continue
      const i = sy * n + sx
      const o = (y * side + x) * 4
      for (let c = 0; c < 3; c++) rgba[o + c] = card[i * 3 + c]
      rgba[o + 3] = 255
    }
  }
  return { size: side, rgba }
}

// ── Main ──────────────────────────────────────────────────────────────────────
const root = path.join(__dirname, '..')
const outDir = path.join(root, 'resources')
const artPng = path.join(outDir, 'brand', 'build-dog.png')
// The dog on the card as a full-bleed square, written beside the art and
// copied byte for byte to the phone app, whose icons are cut from it
// (mobile/scripts/generate-brand-icons.mjs).
const masterOutputs = [
  path.join(outDir, 'brand', 'build-dog-card-1024.png'),
  path.join(root, 'mobile', 'scripts', 'brand', 'build-dog-card-1024.png'),
]
// The figure at the sizes the apps draw it: the desktop's rail and chips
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

process.stdout.write(`Generating icons from ${path.relative(root, artPng)}…\n`)
const cov = artCoverage(decodePNG(fs.readFileSync(artPng)))
const card = cardPixels(cov)
const cardPng = encodePNG(MASTER_SIZE, MASTER_SIZE, card, { channels: 3, filter: 'adaptive' })
for (const file of masterOutputs) {
  fs.writeFileSync(file, cardPng)
  process.stdout.write(`  ✓ ${path.relative(root, file)}  (${MASTER_SIZE}×${MASTER_SIZE}, no alpha)\n`)
}
const master = buildMaster(card)
writeIconSet(master, 'icon')
// The nightly channel's set. The release workflow puts it in place of the
// stable set before it packages a nightly (scripts/release/use-channel-icons.mjs).
const outsideDog = dogSilhouette(cov)
writeIconSet(buildNightlyMaster(master, outsideDog), 'icon-nightly')
const figure = buildFigure(card, outsideDog)
for (const { file, size } of figureOutputs) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, resample(figure, size))
  process.stdout.write(`  ✓ ${path.relative(root, file)}  (${size}×${size})\n`)
}

process.stdout.write('Done.\n')
