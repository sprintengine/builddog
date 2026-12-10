#!/usr/bin/env node
// Time-to-typeable for a window that opens on New chat, and the checks that
// keep the static New chat box (src/renderer/public/boot-composer.js) honest.
//
//   node scripts/measure-time-to-typeable.mjs              # 5 measured launches
//   node scripts/measure-time-to-typeable.mjs --runs 9
//   node scripts/measure-time-to-typeable.mjs --root ../other-checkout --json typeable.json
//
// `--root` measures another checkout's build with this copy of the harness, on
// that checkout's own Electron where it has one. `--json` writes the medians in
// the metrics file shape that the perf scripts share (scripts/perf/compare.mjs),
// before the handoff check runs, so a failed check still leaves the timings.
//
// Requires a build (`npx electron-vite build`). Each run of the script makes one
// throwaway profile with no chats, opens it once so that New chat starts a
// conversation rather than a terminal and records the box, and then:
//   1. launches it `--runs` times and reports, in ms from the renderer's
//      navigation start, when the box took typing, when the window was on
//      screen, and when the real CodeMirror composer was focused;
//   2. launches it once more and types from the moment the box exists straight
//      through the takeover, then checks every keystroke reached the composer,
//      with the caret at the end and focus kept;
//   3. redraws the box over the live panel and counts the device pixels that
//      differ, over the whole panel while both are empty and over the field
//      while both hold the same words.
// Exits non-zero if a keystroke is lost or the box and the panel disagree by
// more than a few pixels of antialiasing.
//
// Launched through Playwright's Electron driver under an allowlisted
// environment and its own SPRINTENGINE_USER_DATA_DIR, as measure-startup.mjs
// does, so it never touches a running Studio or its profile.

import { createRequire } from 'node:module'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { gitCommit, writeMetricsFile } from './perf/compare.mjs'
import { MOCK_KEYCHAIN } from './perf/launch-env.mjs'

// The app can still be writing to its profile for a moment after it has
// closed, which made a single attempt fail now and then with ENOTEMPTY.
const REMOVE_PROFILE = { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }

const require = createRequire(import.meta.url)
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const TYPED = 'refactor the parser so every token keeps its source span and nothing is dropped'
// The pixels that may differ once a shift of less than a pixel is forgiven
// (see `differingPixels`). What is left then is a few dozen pixels on the
// diagonal edges of icons. Each difference that a person could see moves more
// than a thousand: a placeholder in another grey moved 1,220, and a send button
// that stayed grey while the panel's turned green moved 2,345.
const MAX_DIFFERING_PIXELS = 100

let runs = 5
let jsonPath = null
let appRoot = ROOT
for (let i = 2; i < process.argv.length; i += 1) {
  if (process.argv[i] === '--runs') runs = Number(process.argv[++i])
  else if (process.argv[i] === '--json') jsonPath = process.argv[++i]
  else if (process.argv[i] === '--root') appRoot = resolve(process.argv[++i])
  else fail(`unknown argument: ${process.argv[i]}`)
}
if (!Number.isInteger(runs) || runs < 1) fail('--runs must be a positive integer')

// The measured checkout's own Electron, so that its native modules match the
// runtime that loads them; this harness's copy when the checkout has none.
function electronBinary() {
  try {
    return createRequire(join(appRoot, 'package.json'))('electron')
  } catch {
    return require('electron')
  }
}

function fail(message) {
  console.error(`[measure-time-to-typeable] ${message}`)
  process.exit(1)
}

let electronDriver
try {
  ;({ _electron: electronDriver } = require('playwright-core'))
} catch {
  fail('playwright-core is not installed (npm ci).')
}

const PASSTHROUGH_ENV_KEYS = ['PATH', 'HOME', 'SHELL', 'USER', 'LOGNAME', 'LANG', 'LC_ALL', 'TMPDIR', 'TERM', 'DISPLAY']

async function launch(profileDir) {
  const env = {}
  for (const key of PASSTHROUGH_ENV_KEYS) if (process.env[key] !== undefined) env[key] = process.env[key]
  env.SPRINTENGINE_USER_DATA_DIR = profileDir
  env.SPRINTENGINE_ALLOW_MULTI_INSTANCE = '1'
  // A fresh profile on a machine with Claude Code or Codex sessions opens on
  // the import offer instead of New chat. Pointing both CLIs' state at empty
  // directories inside the profile keeps the scan from finding the machine's
  // own sessions, so what is measured does not depend on whose machine it is.
  env.CLAUDE_CONFIG_DIR = join(profileDir, 'claude-config')
  env.CODEX_HOME = join(profileDir, 'codex-home')
  // The boot timeline says when main revealed the window (the splash covers
  // it until then); see src/shared/startup-timeline.ts.
  env.SPRINTENGINE_STARTUP_TIMELINE = '1'
  const app = await electronDriver.launch({
    executablePath: electronBinary(),
    args: [MOCK_KEYCHAIN, appRoot],
    env,
    cwd: appRoot,
  })
  let output = ''
  app.timeline = new Promise((resolve) => {
    const onData = (data) => {
      output += data.toString()
      const match = output.match(/\[startup-timeline-json\] (\{.*\})/)
      if (match) resolve(JSON.parse(match[1]))
    }
    app.process().stdout.on('data', onData)
    app.process().stderr.on('data', onData)
  })
  let page = null
  const deadline = Date.now() + 30_000
  while (!page) {
    page = app.windows().find((win) => /index\.html/.test(win.url())) ?? null
    if (!page && Date.now() > deadline) fail('the workspace window never opened')
    if (!page) await new Promise((resolve) => setTimeout(resolve, 1))
  }
  return { app, page }
}

const REAL_FIELD = '#root [data-composer-field] .cm-content'

// Brings New chat to its composer. The import offer, if it is shown anyway,
// waits on "Not now" before New chat opens. A fresh profile then opens New
// chat on Terminal, which draws a shell prompt and no composer field, so the
// Terminal tag is removed to start a conversation instead. That pick is
// remembered, so every later launch of the profile opens on the composer, as
// it does for a person who has started a conversation before.
async function openComposer(page) {
  const deadline = Date.now() + 30_000
  while (Date.now() < deadline) {
    if (await page.locator('#root [data-composer-field]').count()) return
    const notNow = page.getByRole('button', { name: 'Not now' })
    if (await notNow.count()) await notNow.first().click()
    const toConversation = page.locator('[aria-label="Start as a conversation instead of terminal"]')
    // On a hosted runner the tag's remove button is in the page but never
    // counts as visible, so a click that waits for it to be visible times
    // out. The button is pressed in the page instead, which needs only that
    // it exists.
    if (await toConversation.count()) await toConversation.first().evaluate((button) => button.click())
    await page.waitForTimeout(200)
  }
  throw new Error('New chat never showed its composer')
}

// A fresh profile opens on first-run setup, which is not what this measures.
// The profile starts out with its settings saying that setup is done, in the
// data folder's copy of the settings (workspace-backup.json), which a window
// whose own storage is empty reads its settings back from. Every later launch
// reads them from the window's own storage, as a person's would.
function markSetupDone(profileDir) {
  const envelope = { state: { appSettings: { firstRunSetupDone: true } }, version: 78 }
  const backup = { version: 78, writtenAt: new Date().toISOString(), data: { settings: envelope } }
  writeFileSync(join(profileDir, 'workspace-backup.json'), JSON.stringify(backup))
}

// The first launch of a fresh profile: New chat opens (no chats) and is
// brought to its composer. The panel records the box after it paints.
async function prepare(profileDir) {
  const { app, page } = await launch(profileDir)
  try {
    await openComposer(page)
    await page.waitForFunction(() => Boolean(localStorage.getItem('sprintengine-boot-composer')), null, {
      timeout: 10_000,
    })
    // Local storage reaches the disk a moment after it is written; a profile
    // closed at once can lose the pick and the capture both.
    await page.waitForTimeout(2_000)
  } finally {
    await app.close()
  }
}

async function measureOnce(profileDir) {
  const { app, page } = await launch(profileDir)
  try {
    const seen = {}
    const deadline = Date.now() + 20_000
    while (seen.composerFocused === undefined && Date.now() < deadline) {
      let state
      try {
        state = await page.evaluate((selector) => {
          const field = document.querySelector(selector)
          return {
            now: performance.now(),
            box: performance.getEntriesByName('static-composer-typeable')[0]?.startTime ?? null,
            focused: Boolean(field && field.contains(document.activeElement)),
          }
        }, REAL_FIELD)
      } catch {
        continue
      }
      if (state.box !== null) seen.boxTypeable = Math.round(state.box)
      if (state.focused) seen.composerFocused = Math.round(state.now)
    }
    const timeline = await Promise.race([app.timeline, new Promise((resolve) => setTimeout(resolve, 20_000))])
    const offset = (id) => timeline?.rows.find((row) => row.id === id)?.offsetMs
    const navigation = offset('renderer.navigation-start')
    const reveal = offset('main.reveal')
    if (navigation !== undefined && reveal !== undefined) seen.onScreen = Math.round(reveal - navigation)
    // What the person can do: type once the window is on screen and something
    // in it takes keys.
    const firstField = Math.min(seen.boxTypeable ?? Infinity, seen.composerFocused ?? Infinity)
    if (seen.onScreen !== undefined && Number.isFinite(firstField)) {
      seen.typeableOnScreen = Math.max(seen.onScreen, firstField)
    }
    return seen
  } finally {
    await app.close()
  }
}

async function handoff(profileDir) {
  const { app, page } = await launch(profileDir)
  try {
    await page.waitForFunction(() => Boolean(document.querySelector('[data-static-composer]')), null, {
      polling: 1,
      timeout: 30_000,
    })
    await page.evaluate(() => {
      const input = document.querySelector('[data-static-composer-input]')
      window.__boxHandoff = { typedIntoBox: null }
      new MutationObserver((_, observer) => {
        if (document.querySelector('[data-static-composer]')) return
        window.__boxHandoff.typedIntoBox = input.value.length
        observer.disconnect()
      }).observe(document.body, { childList: true })
    })
    await page.keyboard.type(TYPED, { delay: 12 })
    await page.waitForSelector(REAL_FIELD)
    await page.waitForTimeout(300)
    const result = await page.evaluate((selector) => {
      const content = document.querySelector(selector)
      const selection = window.getSelection()
      return {
        text: content.textContent,
        focused: content.contains(document.activeElement),
        caret: selection?.isCollapsed && content.contains(selection.focusNode) ? selection.focusOffset : null,
        typedIntoBox: window.__boxHandoff.typedIntoBox,
      }
    }, REAL_FIELD)

    // The box redrawn over the live panel, everything blurred so that no caret
    // is in the picture. The panel puts its suggestion cards away once its
    // field holds words, and the box keeps the empty panel's layout that it was
    // captured in, so the two are compared twice: the whole panel while both
    // are empty, and the field alone while both hold the same words.
    const rectOf = (selector) =>
      page.evaluate((target) => {
        const rect = document.querySelector(target).getBoundingClientRect()
        return { x: rect.x, y: rect.y, width: rect.width, height: rect.height }
      }, selector)
    await page.evaluate(() => document.activeElement?.blur())
    await page.waitForTimeout(200)
    const fieldClip = await rectOf('#root [data-composer-field]')
    const panelWords = await page.screenshot({ clip: fieldClip })
    await page.click(REAL_FIELD)
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.press('Backspace')
    await page.evaluate(() => document.activeElement?.blur())
    await page.waitForTimeout(500)
    const doorClip = await rectOf('#root [data-new-chat-door]')
    const panelEmpty = await page.screenshot({ clip: doorClip })
    await page.evaluate(async () => {
      await new Promise((resolve) => {
        const script = document.createElement('script')
        script.src = './boot-composer.js'
        script.onload = resolve
        document.body.appendChild(script)
      })
      document.querySelector('[data-static-composer-input]').blur()
    })
    await page.waitForTimeout(200)
    const boxEmpty = await page.screenshot({ clip: doorClip })
    await page.evaluate((text) => {
      const input = document.querySelector('[data-static-composer-input]')
      input.value = text
      // As typing would, so that the box shows what it shows for typed words.
      input.dispatchEvent(new Event('input', { bubbles: true }))
      input.blur()
    }, TYPED)
    await page.waitForTimeout(200)
    const boxField = await rectOf('[data-static-composer] [data-composer-field]')
    const boxWords = await page.screenshot({ clip: { ...fieldClip, x: boxField.x, y: boxField.y } })
    const differingPixels = (first, second) =>
      page.evaluate(
        async ([a, b]) => {
          const load = (data) =>
            new Promise((resolve) => {
              const image = new Image()
              image.onload = () => resolve(image)
              image.src = `data:image/png;base64,${data}`
            })
          const [first, second] = await Promise.all([load(a), load(b)])
          const canvas = document.createElement('canvas')
          canvas.width = first.width
          canvas.height = first.height
          const context = canvas.getContext('2d')
          context.drawImage(first, 0, 0)
          const one = context.getImageData(0, 0, canvas.width, canvas.height).data
          context.clearRect(0, 0, canvas.width, canvas.height)
          context.drawImage(second, 0, 0)
          const two = context.getImageData(0, 0, canvas.width, canvas.height).data
          const { width, height } = canvas
          // A pixel matches when each of its channels lies within the range of
          // the other image's pixels around it, one device pixel each way, with
          // a little slack. The box copies the panel's position to a fraction
          // of a pixel, and the two round that fraction a little differently,
          // so every edge of every letter is blended a shade apart. Such a
          // shift stays inside the range. A shift of two pixels or more, or a
          // colour that the panel does not have, falls outside it.
          const SLACK = 8
          const fits = (from, into, x, y) => {
            const at = (y * width + x) * 4
            for (let channel = 0; channel < 3; channel += 1) {
              let low = 255
              let high = 0
              for (let dy = -1; dy <= 1; dy += 1) {
                for (let dx = -1; dx <= 1; dx += 1) {
                  const nx = x + dx
                  const ny = y + dy
                  if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue
                  const value = into[(ny * width + nx) * 4 + channel]
                  if (value < low) low = value
                  if (value > high) high = value
                }
              }
              const value = from[at + channel]
              if (value < low - SLACK || value > high + SLACK) return false
            }
            return true
          }
          let count = 0
          for (let y = 0; y < height; y += 1) {
            for (let x = 0; x < width; x += 1) {
              if (!fits(one, two, x, y) || !fits(two, one, x, y)) count += 1
            }
          }
          return count
        },
        [first.toString('base64'), second.toString('base64')],
      )
    return {
      ...result,
      differingEmpty: await differingPixels(panelEmpty, boxEmpty),
      differingWords: await differingPixels(panelWords, boxWords),
    }
  } finally {
    await app.close()
  }
}

function median(values) {
  const sorted = values.filter((value) => typeof value === 'number').sort((a, b) => a - b)
  if (sorted.length === 0) return null
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

// The metrics file names, in the shape that the perf scripts share.
const METRIC_NAMES = {
  boxTypeable: 'typeable.box_ms',
  onScreen: 'typeable.on_screen_ms',
  composerFocused: 'typeable.composer_focused_ms',
  typeableOnScreen: 'typeable.typeable_on_screen_ms',
}

function writeMetrics(samples) {
  const metrics = {}
  for (const [key, name] of Object.entries(METRIC_NAMES)) {
    const value = median(samples.map((sample) => sample[key]))
    if (value !== null) metrics[name] = { value, unit: 'ms' }
  }
  const target = resolve(ROOT, jsonPath)
  writeMetricsFile(target, { schema: 1, commit: gitCommit(appRoot), metrics })
  console.log(`[measure-time-to-typeable] wrote ${target}`)
}

const profileDir = mkdtempSync(join(tmpdir(), 'sprintengine-typeable-'))
try {
  markSetupDone(profileDir)
  await prepare(profileDir)
  const samples = []
  for (let index = 0; index < runs; index += 1) {
    const sample = await measureOnce(profileDir)
    samples.push(sample)
    console.log(`  run ${index + 1}: ${JSON.stringify(sample)}`)
  }
  console.log('\n  ms from renderer navigation start (median)')
  for (const [key, label] of [
    ['boxTypeable', 'static New chat box takes typing'],
    ['onScreen', 'window on screen (splash closed)'],
    ['composerFocused', 'CodeMirror composer focused'],
    ['typeableOnScreen', 'typeable with the window on screen'],
  ]) {
    console.log(`  ${String(median(samples.map((sample) => sample[key]))).padStart(6)}  ${label}`)
  }
  if (jsonPath) writeMetrics(samples)

  const check = await handoff(profileDir)
  console.log(
    `\n  handoff: ${check.typedIntoBox} of ${TYPED.length} keys typed into the box before the takeover; ` +
      `composer holds ${check.text.length}, caret ${check.caret}, focused ${check.focused}`,
  )
  console.log(
    `  pixels: ${check.differingEmpty} differ between the empty box and the empty panel, ` +
      `${check.differingWords} between their fields holding the same words`,
  )
  if (check.text !== TYPED) fail(`keystrokes were lost: the composer holds ${JSON.stringify(check.text)}`)
  if (!check.focused || check.caret !== TYPED.length) fail('the caret or focus did not move into the composer')
  if (check.differingEmpty > MAX_DIFFERING_PIXELS)
    fail(`the empty box and the empty panel differ by ${check.differingEmpty} pixels`)
  if (check.differingWords > MAX_DIFFERING_PIXELS)
    fail(`the fields of the box and the panel differ by ${check.differingWords} pixels`)
} finally {
  rmSync(profileDir, REMOVE_PROFILE)
}
