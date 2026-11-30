#!/usr/bin/env node
/**
 * The dawn a stable build opens on: the splash plate's sibling to the nightly
 * build's night sky (`./night-sky.js`). A sunrise behind layered mountain
 * ridges, blurred until it is only colour: a warm glow right of centre, a dusky
 * violet sky, and ridges that dissolve into a teal haze. There is no sun disc,
 * no horizon line and no edge anywhere, so the dog's tile and the wordmark in
 * front stay the only figures on the plate.
 *
 * Generated, not painted, so the committed PNG has a source that reproduces it
 * byte for byte: nothing here is random, and the encoder is the shared one in
 * `./png.js`. Run it directly to rewrite the plate:
 *
 *   node scripts/brand/dawn-mountains.js
 *
 * Output: src/renderer/src/assets/backdrops/splash-dawn-mountains.png
 * (960 × 640, the 480 × 320 splash window at 2×).
 *
 * The plate carries its own quiet centre, as the night sky does: a soft pool of
 * the app's ground behind the tile and the wordmark, and a darker rim, so the
 * splash needs no scrim over it.
 */

'use strict'
const fs = require('fs')
const path = require('path')
const { encodePNG } = require('./png')

const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16))

// The sky, top to bottom: dusk violet into a warm band low down, then the haze.
const SKY = [
  [0, hex('#24232f')],
  [0.32, hex('#4e414e')],
  [0.61, hex('#9a705c')],
  [0.82, hex('#76665e')],
  [1, hex('#353e40')],
]
// The sun is a glow, never a disc: its centre, its colour and how far it reaches.
const SUN = { u: 0.68, v: 0.44, radius: 0.15, colour: hex('#e7bd83'), strength: 0.9 }
// A faint warm haze along the far ridge, under the glow.
const HAZE = { u: 0.667, v: 0.541, rx: 0.26, ry: 0.06, colour: hex('#c4997a'), strength: 0.16 }
// Three ridges, far to near, as points on a 900 × 560 sketch scaled to the plate.
const RIDGES = [
  {
    colour: hex('#7f6b72'),
    opacity: 0.72,
    points: [
      [-160, 410],
      [-40, 363],
      [103, 285],
      [226, 348],
      [348, 301],
      [443, 344],
      [559, 312],
      [654, 268],
      [752, 305],
      [857, 244],
      [1060, 315],
    ],
  },
  {
    colour: hex('#4e5960'),
    opacity: 1,
    points: [
      [-160, 418],
      [42, 356],
      [164, 395],
      [282, 338],
      [404, 396],
      [514, 372],
      [625, 413],
      [758, 348],
      [863, 381],
      [1060, 317],
    ],
  },
  {
    colour: hex('#293e40'),
    opacity: 1,
    points: [
      [-160, 447],
      [-25, 425],
      [99, 450],
      [240, 416],
      [374, 458],
      [509, 429],
      [632, 467],
      [763, 421],
      [932, 440],
      [1060, 419],
    ],
  },
]
const SKETCH_WIDTH = 900
const SKETCH_HEIGHT = 560
// The blur, as a share of the plate's width: wide enough that no ridge keeps an edge.
const BLUR = 0.05
// The app's dark ground (--sem-color-bg-app, ref ink-950), which the quiet
// centre and the rim settle toward.
const APP_GROUND = [8, 8, 12]

function skyAt(v) {
  for (let i = 1; i < SKY.length; i++) {
    const [v1, c1] = SKY[i]
    if (v <= v1) {
      const [v0, c0] = SKY[i - 1]
      const t = (v - v0) / (v1 - v0)
      return c0.map((c, k) => c + (c1[k] - c) * t)
    }
  }
  return SKY[SKY.length - 1][1]
}

function ridgeTop(points, x) {
  for (let i = 1; i < points.length; i++) {
    const [x1, y1] = points[i]
    if (x <= x1) {
      const [x0, y0] = points[i - 1]
      return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0)
    }
  }
  return points[points.length - 1][1]
}

function mix(pixel, colour, amount) {
  for (let c = 0; c < 3; c++) pixel[c] += (colour[c] - pixel[c]) * amount
}

// One pass of a running-sum box blur along rows (step 1) or columns (step width).
function boxBlur(src, dst, width, height, radius, horizontal) {
  const lines = horizontal ? height : width
  const length = horizontal ? width : height
  const stride = horizontal ? 1 : width
  const span = radius * 2 + 1
  for (let line = 0; line < lines; line++) {
    const start = horizontal ? line * width : line
    for (let c = 0; c < 3; c++) {
      let sum = 0
      for (let i = -radius; i <= radius; i++) {
        const j = Math.min(length - 1, Math.max(0, i))
        sum += src[(start + j * stride) * 3 + c]
      }
      for (let i = 0; i < length; i++) {
        dst[(start + i * stride) * 3 + c] = sum / span
        const out = Math.max(0, i - radius)
        const into = Math.min(length - 1, i + radius + 1)
        sum += src[(start + into * stride) * 3 + c] - src[(start + out * stride) * 3 + c]
      }
    }
  }
}

// Three box passes each way approximate a Gaussian closely enough that no
// ridge or band shows a step.
function gaussianBlur(pixels, width, height, sigma) {
  const radius = Math.max(1, Math.round(Math.sqrt((12 * sigma * sigma) / 3 + 1) / 2))
  const scratch = new Float32Array(pixels.length)
  for (let pass = 0; pass < 3; pass++) {
    boxBlur(pixels, scratch, width, height, radius, true)
    boxBlur(scratch, pixels, width, height, radius, false)
  }
}

function smoothstep(e0, e1, x) {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)))
  return t * t * (3 - 2 * t)
}

function renderDawnMountains({ width, height }) {
  const pixels = new Float32Array(width * height * 3)
  const sx = SKETCH_WIDTH / width
  const sy = SKETCH_HEIGHT / height
  const aspect = width / height
  const pixel = [0, 0, 0]

  for (let y = 0; y < height; y++) {
    const v = y / (height - 1)
    const sky = skyAt(v)
    for (let x = 0; x < width; x++) {
      const u = x / (width - 1)
      pixel[0] = sky[0]
      pixel[1] = sky[1]
      pixel[2] = sky[2]

      const sun = Math.hypot((u - SUN.u) * aspect, v - SUN.v) / SUN.radius
      mix(pixel, SUN.colour, SUN.strength * Math.exp(-sun * sun))

      const haze = Math.hypot((u - HAZE.u) / HAZE.rx, (v - HAZE.v) / HAZE.ry)
      mix(pixel, HAZE.colour, HAZE.strength * Math.exp(-haze * haze))

      const sketchX = x * sx
      const sketchY = y * sy
      for (const ridge of RIDGES) {
        if (sketchY >= ridgeTop(ridge.points, sketchX)) mix(pixel, ridge.colour, ridge.opacity)
      }

      const o = (y * width + x) * 3
      pixels[o] = pixel[0]
      pixels[o + 1] = pixel[1]
      pixels[o + 2] = pixel[2]
    }
  }

  gaussianBlur(pixels, width, height, BLUR * width)

  // The quiet centre and the rim, after the blur so both stay smooth.
  for (let y = 0; y < height; y++) {
    const v = y / (height - 1)
    for (let x = 0; x < width; x++) {
      const u = x / (width - 1)
      const centre = Math.hypot((u - 0.5) / 0.3, (v - 0.53) / 0.42)
      const pool = 0.5 * (1 - smoothstep(0, 1, centre))
      const edge = Math.hypot((u - 0.52) / 0.75, (v - 0.53) / 1)
      const rim = 0.42 * smoothstep(0.25, 1, edge)
      const o = (y * width + x) * 3
      for (let c = 0; c < 3; c++) {
        let value = pixels[o + c]
        value += (APP_GROUND[c] - value) * pool
        value += (APP_GROUND[c] - value) * rim
        pixels[o + c] = value
      }
    }
  }

  // Quantise with the night sky's ordered dither, so the long gradients do not
  // band into visible steps.
  const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5]
  const out = Buffer.alloc(width * height * 3)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const threshold = (BAYER[(y & 3) * 4 + (x & 3)] + 0.5) / 16 - 0.5
      const o = (y * width + x) * 3
      for (let c = 0; c < 3; c++) out[o + c] = Math.max(0, Math.min(255, Math.round(pixels[o + c] + threshold)))
    }
  }
  return out
}

const SPLASH_WIDTH = 960
const SPLASH_HEIGHT = 640
const SPLASH_OUTPUT = path.join(
  __dirname,
  '..',
  '..',
  'src',
  'renderer',
  'src',
  'assets',
  'backdrops',
  'splash-dawn-mountains.png',
)

if (require.main === module) {
  const pixels = renderDawnMountains({ width: SPLASH_WIDTH, height: SPLASH_HEIGHT })
  const png = encodePNG(SPLASH_WIDTH, SPLASH_HEIGHT, pixels, { channels: 3, filter: 'adaptive', level: 9 })
  fs.writeFileSync(SPLASH_OUTPUT, png)
  process.stdout.write(
    `  ✓ ${path.relative(path.join(__dirname, '..', '..'), SPLASH_OUTPUT)}  (${SPLASH_WIDTH}×${SPLASH_HEIGHT}, ${Math.round(png.length / 1024)} KB)\n`,
  )
}

module.exports = { renderDawnMountains }
