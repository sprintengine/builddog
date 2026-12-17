#!/usr/bin/env node
// Cuts every launcher icon, the splash logos and the in-app mark from the
// BuildDog icon.
//
//   node scripts/generate-brand-icons.mjs      (or: npm run brand:icons)
//
// The phone wears the same icon as the desktop app: the brand's orange hound
// on its graphite tile with faint diagonal lines. Nothing is drawn here. The masters are read from
// scripts/brand/, which the desktop's icon generator (scripts/generate-icons.js
// at the repository root) writes byte for byte from the kit's vector art
// (resources/brand/). To change the icon, change the art there, run
// `npm run brand:render` and `npm run icons` at the root, then run this one;
// never edit an output.
//
//   build-dog-card-1024.png        the stable icon full bleed, RGB, tile to its
//                                  edges: what every launcher icon is cut from
//   build-dog-foreground-1024.png  the hound alone on transparency, placed as
//                                  on the card: Android's adaptive foreground
//   build-dog-background-1024.png  the lined tile alone, RGB, the whole 108dp
//                                  layer: Android's adaptive background
//   build-dog-hound-1024.png       the hound alone, centred: the splash logo
//
// Every cut output takes its own silhouette: coverage is supersampled 4x and
// boundary pixels keep the master's colour at partial alpha. Sizes are
// area-averaged from the master in premultiplied alpha, which keeps edges clean
// at sizes that do not divide 1024 evenly.
//
// Outputs (all committed):
//
//   iOS  ios/BuildDog/Images.xcassets/AppIcon.appiconset/App-Icon-1024x1024@1x.png
//        Full-bleed square, RGB with no alpha channel. iOS applies its own
//        corner mask, and App Store Connect rejects an icon with transparency.
//        ios/BuildDog/Images.xcassets/SplashScreenLogo.imageset/image{,-dark}{,@2x,@3x}.png
//        The hound, centred, for both appearances (see README-splash.md).
//   Android  android/app/src/main/res/mipmap-<density>/
//        ic_launcher.png             the rounded card, as on the Mac (API < 26)
//        ic_launcher_round.png       the card clipped to a circle (API < 26)
//        ic_launcher_foreground.png  the adaptive icon's foreground: the hound
//                                    alone on transparency, see FOREGROUND below
//        ic_launcher_tile.png        the adaptive icon's background: the tile's
//                                    tones and lines, opaque, no hound
//        android/app/src/main/res/drawable{,-night}-<density>/splashscreen_logo.png
//        The hound, centred, for both appearances.
//   App  src/assets/brand/build-dog-card{,@2x,@3x}.png — the rounded card at
//        128pt, the mark the welcome screen draws. (The header's hound,
//        build-dog-figure*.png, comes from the desktop generator.)
//        src/assets/brand/dog-portrait{,@2x,@3x}.png — Dog's face, the brand
//        kit's still portrait (resources/brand/mascot/portrait.png) at 20pt,
//        each of its pixels a whole square of device pixels, which the chat
//        list's top bar draws as the way into his chat.
//        src/assets/brand/dog-sprites{,@2x,@3x}.png — the brand kit's sprite
//        sheet (resources/brand/mascot/sprites.png) with each of its pixels
//        2pt square, as the desktop draws him in a chat, which the chat
//        screen plays at the foot of Dog's own chat (features/dog/ChatDog.tsx).
//   Expo mirrors (inert while ios/ and android/ are checked in, kept honest):
//        src/assets/brand/app-icon.png, android-adaptive-foreground.png,
//        android-adaptive-background.png.

import { Buffer } from 'node:buffer'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

import { decodePNG, encodePNG } from './brand/png.mjs'

const repoRoot = fileURLToPath(new URL('..', import.meta.url))
const MASTER = join(repoRoot, 'scripts/brand/build-dog-card-1024.png')
const FOREGROUND_MASTER = join(repoRoot, 'scripts/brand/build-dog-foreground-1024.png')
const BACKGROUND_MASTER = join(repoRoot, 'scripts/brand/build-dog-background-1024.png')
const HOUND_MASTER = join(repoRoot, 'scripts/brand/build-dog-hound-1024.png')
const SPLASH = join(repoRoot, 'ios/BuildDog/Images.xcassets/SplashScreenLogo.imageset')
const RES = join(repoRoot, 'android/app/src/main/res')
const IOS_ICON = join(repoRoot, 'ios/BuildDog/Images.xcassets/AppIcon.appiconset/App-Icon-1024x1024@1x.png')
const BRAND = join(repoRoot, 'src/assets/brand')
const DOG_PORTRAIT = join(repoRoot, '../resources/brand/mascot/portrait.png')
const DOG_SPRITES = join(repoRoot, '../resources/brand/mascot/sprites.png')
/** Points per pixel of the sprite sheet: the desktop's `TRANSCRIPT_DOG_SCALE`. */
const DOG_SPRITE_SCALE = 2

const RADIUS_RATIO = 236 / 1024 // the desktop icon's corner
const SS = 4 // coverage supersampling

// FOREGROUND. An adaptive icon is a 108dp square of which launchers show at most
// the central 72dp, masked to a shape of their choosing, and only the central
// 66dp circle is guaranteed to survive every mask. The card maps onto that
// visible 72dp, shrunk by FOREGROUND_SCALE, which keeps the hound's far points
// (its jaw and the tip of its neck) about 31dp from centre, inside the circle.
const FOREGROUND_SCALE = 0.92
const ADAPTIVE_CANVAS_DP = 108
const ADAPTIVE_VISIBLE_DP = 72

const DENSITIES = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 }
const LEGACY_DP = 48

// SPLASH. The hound spans this share of the splash logo's width, about what the
// wordmark it replaced took.
const SPLASH_SPAN = 0.55
const SPLASH_IOS_PT = 100
const SPLASH_ANDROID_DP = 288

// ── Geometry ────────────────────────────────────────────────────────────────

function inRoundedRect(x, y, n, r) {
  if (x < 0 || x > n || y < 0 || y > n) return false
  const cx = x < r ? r : x > n - r ? n - r : x
  const cy = y < r ? r : y > n - r ? n - r : y
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r
}

function inCircle(x, y, n) {
  const h = n / 2
  return (x - h) ** 2 + (y - h) ** 2 <= h * h
}

/** Fraction of pixel (x, y) that `inside` covers, supersampled SS×SS. */
function coverage(x, y, inside) {
  let covered = 0
  for (let sy = 0; sy < SS; sy++) {
    for (let sx = 0; sx < SS; sx++) {
      if (inside(x + (sx + 0.5) / SS, y + (sy + 0.5) / SS)) covered++
    }
  }
  return covered / (SS * SS)
}

// ── Layers ──────────────────────────────────────────────────────────────────
// A layer is a square of premultiplied RGBA floats: colour channels 0–255
// already multiplied by alpha, alpha 0–1.

function readPNG(file) {
  const { width, height, bpp, pixels } = decodePNG(readFileSync(file))
  if (width !== height) throw new Error(`${relative(repoRoot, file)} must be square, got ${width}x${height}`)
  return { n: width, bpp, pixels }
}

function readMaster(file = MASTER) {
  const { n, bpp, pixels } = readPNG(file)
  const rgb = new Float32Array(n * n * 3)
  for (let i = 0; i < n * n; i++) {
    for (let c = 0; c < 3; c++) rgb[i * 3 + c] = pixels[i * bpp + c]
  }
  return { n, rgb, radius: RADIUS_RATIO * n }
}

/** An RGBA master as a premultiplied layer, as drawn. */
function imageLayer(file) {
  const { n, bpp, pixels } = readPNG(file)
  if (bpp !== 4) throw new Error(`${relative(repoRoot, file)} must have an alpha channel`)
  const out = new Float32Array(n * n * 4)
  for (let i = 0; i < n * n; i++) {
    const a = pixels[i * 4 + 3] / 255
    for (let c = 0; c < 3; c++) out[i * 4 + c] = pixels[i * 4 + c] * a
    out[i * 4 + 3] = a
  }
  return { size: n, px: out }
}

/**
 * The master cut to a silhouette: covered pixels keep the master's colour,
 * boundary pixels at partial alpha. `inside` of null is the full square.
 */
function cardLayer(master, inside) {
  const { n, rgb } = master
  const out = new Float32Array(n * n * 4)
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const i = y * n + x
      const a = inside ? coverage(x, y, inside) : 1
      if (a === 0) continue
      for (let c = 0; c < 3; c++) out[i * 4 + c] = rgb[i * 3 + c] * a
      out[i * 4 + 3] = a
    }
  }
  return { size: n, px: out }
}

/** `layer` centred on a transparent square `canvas` pixels wide. */
function padLayer(layer, canvas) {
  const off = Math.round((canvas - layer.size) / 2)
  const out = new Float32Array(canvas * canvas * 4)
  for (let y = 0; y < layer.size; y++) {
    out.set(layer.px.subarray(y * layer.size * 4, (y + 1) * layer.size * 4), ((y + off) * canvas + off) * 4)
  }
  return { size: canvas, px: out }
}

/** Area-average `layer` down to `size`, returning straight 8-bit RGBA. */
function resample(layer, size) {
  const { size: n, px } = layer
  const scale = n / size
  const out = Buffer.alloc(size * size * 4)
  for (let y = 0; y < size; y++) {
    const y0 = y * scale
    const y1 = (y + 1) * scale
    for (let x = 0; x < size; x++) {
      const x0 = x * scale
      const x1 = (x + 1) * scale
      let r = 0
      let g = 0
      let b = 0
      let a = 0
      let w = 0
      for (let sy = Math.floor(y0); sy < Math.ceil(y1); sy++) {
        const wy = Math.min(y1, sy + 1) - Math.max(y0, sy)
        for (let sx = Math.floor(x0); sx < Math.ceil(x1); sx++) {
          const wt = (Math.min(x1, sx + 1) - Math.max(x0, sx)) * wy
          if (wt <= 0) continue
          const o = (sy * n + sx) * 4
          r += px[o] * wt
          g += px[o + 1] * wt
          b += px[o + 2] * wt
          a += px[o + 3] * wt
          w += wt
        }
      }
      const o = (y * size + x) * 4
      if (a <= 0) continue
      out[o] = Math.round(r / a)
      out[o + 1] = Math.round(g / a)
      out[o + 2] = Math.round(b / a)
      out[o + 3] = Math.round((a / w) * 255)
    }
  }
  return out
}

// ── Writing ─────────────────────────────────────────────────────────────────

/**
 * A pixel-art master scaled up by a whole `factor`, each pixel to a square,
 * so that it stays crisp. Averaging would blur a picture this small.
 */
function writePixelArt(file, master, factor) {
  const { width, height, bpp, pixels } = decodePNG(readFileSync(master))
  if (bpp !== 4) throw new Error(`${relative(repoRoot, master)} must have an alpha channel`)
  const out = Buffer.alloc(width * factor * height * factor * 4)
  for (let y = 0; y < height * factor; y++) {
    for (let x = 0; x < width * factor; x++) {
      const from = (Math.floor(y / factor) * width + Math.floor(x / factor)) * 4
      pixels.copy(out, (y * width * factor + x) * 4, from, from + 4)
    }
  }
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, encodePNG(width * factor, height * factor, out, { channels: 4 }))
  process.stdout.write(`  ${relative(repoRoot, file)}  (${width * factor}x${height * factor})\n`)
}

function write(file, layer, size, { opaque = false } = {}) {
  const rgba = resample(layer, size)
  let png
  if (opaque) {
    const rgb = Buffer.alloc(size * size * 3)
    for (let i = 0; i < size * size; i++) {
      if (rgba[i * 4 + 3] !== 255) throw new Error(`${relative(repoRoot, file)} must be opaque`)
      rgba.copy(rgb, i * 3, i * 4, i * 4 + 3)
    }
    png = encodePNG(size, size, rgb, { channels: 3 })
  } else {
    png = encodePNG(size, size, rgba, { channels: 4 })
  }
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, png)
  process.stdout.write(`  ${relative(repoRoot, file)}  (${size}x${size}${opaque ? ', no alpha' : ''})\n`)
}

function main() {
  process.stdout.write(`Cutting icons from ${relative(repoRoot, MASTER)}\n`)
  const master = readMaster()
  const { n, radius } = master

  const square = cardLayer(master, null)
  const rounded = cardLayer(master, (x, y) => inRoundedRect(x, y, n, radius))
  const round = cardLayer(master, (x, y) => inCircle(x, y, n))
  const foreground = padLayer(
    imageLayer(FOREGROUND_MASTER),
    Math.round((n * ADAPTIVE_CANVAS_DP) / ADAPTIVE_VISIBLE_DP / FOREGROUND_SCALE),
  )

  // The adaptive background is drawn for the whole 108dp layer, so it is
  // written as it is, square and opaque, with no cut.
  const tile = cardLayer(readMaster(BACKGROUND_MASTER), null)

  write(IOS_ICON, square, 1024, { opaque: true })

  const hound = imageLayer(HOUND_MASTER)
  const splash = padLayer(hound, Math.round(hound.size / SPLASH_SPAN))
  for (const [suffix, factor] of [['', 1], ['@2x', 2], ['@3x', 3]]) {
    for (const look of ['', '-dark']) write(join(SPLASH, `image${look}${suffix}.png`), splash, SPLASH_IOS_PT * factor)
  }
  for (const [density, factor] of Object.entries(DENSITIES)) {
    for (const night of ['', '-night']) {
      write(join(RES, `drawable${night}-${density}`, 'splashscreen_logo.png'), splash, SPLASH_ANDROID_DP * factor)
    }
  }

  for (const [density, factor] of Object.entries(DENSITIES)) {
    const dir = join(RES, `mipmap-${density}`)
    write(join(dir, 'ic_launcher.png'), rounded, LEGACY_DP * factor)
    write(join(dir, 'ic_launcher_round.png'), round, LEGACY_DP * factor)
    write(join(dir, 'ic_launcher_foreground.png'), foreground, ADAPTIVE_CANVAS_DP * factor)
    write(join(dir, 'ic_launcher_tile.png'), tile, ADAPTIVE_CANVAS_DP * factor, { opaque: true })
  }

  for (const [suffix, factor] of [['', 1], ['@2x', 2], ['@3x', 3]]) {
    write(join(BRAND, `build-dog-card${suffix}.png`), rounded, 128 * factor)
  }

  for (const [suffix, factor] of [['', 1], ['@2x', 2], ['@3x', 3]]) {
    writePixelArt(join(BRAND, `dog-portrait${suffix}.png`), DOG_PORTRAIT, factor)
  }
  for (const [suffix, factor] of [['', 1], ['@2x', 2], ['@3x', 3]]) {
    writePixelArt(join(BRAND, `dog-sprites${suffix}.png`), DOG_SPRITES, factor * DOG_SPRITE_SCALE)
  }

  write(join(BRAND, 'app-icon.png'), square, 1024, { opaque: true })
  write(join(BRAND, 'android-adaptive-foreground.png'), foreground, 1024)
  write(join(BRAND, 'android-adaptive-background.png'), tile, 1024, { opaque: true })

  for (const name of ['ic_launcher.xml', 'ic_launcher_round.xml']) {
    const xml = readFileSync(join(RES, 'mipmap-anydpi-v26', name), 'utf8')
    if (!xml.includes('<background android:drawable="@mipmap/ic_launcher_tile"/>')) {
      throw new Error(`res/mipmap-anydpi-v26/${name}: the adaptive background must be @mipmap/ic_launcher_tile`)
    }
  }
  process.stdout.write('Done.\n')
}

main()
