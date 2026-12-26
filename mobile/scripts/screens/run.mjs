#!/usr/bin/env node
// Pictures of every screen of the phone app, drawn in Chromium at a phone's
// size, for looking through by hand and for comparing two builds.
//
//   npm ci && (cd .. && npm ci --ignore-scripts)
//   npm run screens
//   npm run screens -- --only chat,settings --sizes l --themes dark
//   npm run screens -- --app ../../other-checkout --passes 2 --out ../../before
//
// The app is React Native, and `react-native-web` draws the same components in
// a page. Metro bundles the app as it is, with a stand-in for each native
// module that has no web half (metro.config.js, stand-ins/), over the fixture
// desktop of the verify harness (`src/__verify__/`). Nothing here is in a build
// of the app, and it needs no simulator, no desktop and no network.
//
// So these pictures show layout, words, colours and states. They do not show
// the system's own parts: the keyboard, the status bar, alerts, the share
// sheet, native scrolling and screen changes. A change to those is looked at
// on a phone.
//
// It writes what the desktop's walk writes (scripts/screens/run.mjs at the
// repository's root), so the same script compares two of them:
//   npm run screens:compare -- <before> <after> --out <changes>    (at the root)
//
// Options:
//   --app <dir>     the checkout to draw (default: this one); its phone packages
//                   have to be installed
//   --out <dir>     default: ../.builddog-phone-screens/<time> beside the checkout
//   --passes <n>    take everything n times (default 1). A comparison wants 2
//   --only a,b      screens whose name starts with any of these
//   --sizes s,l     s is 360×740 as an Android phone, l is 390×844 as an iPhone
//   --themes light,dark
//   --jobs <n>      screens drawn at once (default 3)
//   --web <dir>     a bundle that an earlier run made, to skip making one; a
//                   folder that is not there yet is made and kept

import { execFileSync } from 'node:child_process'
import { createReadStream, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, extname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

import { chromium } from 'playwright-core'

import { writeReport } from '../../../scripts/screens/report.mjs'
import { routes } from './coverage.mjs'
import { makePhone } from './phone.mjs'
import { SCREENS } from './screens.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(HERE, '..', '..', '..')

/**
 * Each size with the room its phone's own bars take, and the typeface that its
 * system draws. Android's is Roboto; Inter stands in for the iPhone's, which
 * may not be shipped, and is about as wide.
 */
const SIZES = {
  s: { width: 360, height: 740, insets: { top: 24, bottom: 24 }, font: 'roboto' },
  l: { width: 390, height: 844, insets: { top: 47, bottom: 34 }, font: 'inter' },
}
const FONT_FOLDERS = { roboto: join(HERE, '..', '..', 'node_modules'), inter: join(ROOT, 'node_modules') }

// Every screen opens at this moment and its picture is taken at the other one,
// so that ages, timers and clocks read the same in every run.
const OPENED_AT = Date.parse('2026-09-01T21:00:00Z')
const PICTURED_AT = OPENED_AT + 90_300

const log = (message) => console.log(`[screens] ${message}`)
function fail(message) {
  console.error(`[screens] ${message}`)
  process.exit(1)
}

function parseArgs(argv) {
  const options = { app: ROOT, out: null, passes: 1, only: null, sizes: ['s', 'l'], themes: ['light', 'dark'], jobs: 3, web: null }
  for (let i = 0; i < argv.length; i += 1) {
    const list = () => argv[++i].split(',').filter(Boolean)
    const arg = argv[i]
    if (arg === '--app') options.app = resolve(argv[++i])
    else if (arg === '--out') options.out = resolve(argv[++i])
    else if (arg === '--web') options.web = resolve(argv[++i])
    else if (arg === '--passes') options.passes = Number(argv[++i])
    else if (arg === '--jobs') options.jobs = Number(argv[++i])
    else if (arg === '--only') options.only = list()
    else if (arg === '--sizes') options.sizes = list()
    else if (arg === '--themes') options.themes = list()
    else fail(`unknown option: ${arg}`)
  }
  if (!(options.passes >= 1)) fail('--passes takes a number of 1 or more')
  if (!(options.jobs >= 1)) fail('--jobs takes a number of 1 or more')
  for (const size of options.sizes) if (!SIZES[size]) fail(`unknown size: ${size}`)
  for (const theme of options.themes) if (theme !== 'light' && theme !== 'dark') fail(`unknown theme: ${theme}`)
  return options
}

/** The app as a page, in `outDir`. */
function bundle(app, outDir) {
  const mobile = join(app, 'mobile')
  if (!existsSync(join(mobile, 'node_modules', 'react-native-web')))
    fail(`the phone's packages are not installed in ${mobile}. Run \`npm ci\` there first.`)
  log('bundling the app')
  execFileSync(process.execPath, [join(mobile, 'node_modules', 'expo', 'bin', 'cli'), 'export', '--platform', 'web', '--output-dir', outDir], {
    cwd: mobile,
    stdio: ['ignore', 'ignore', 'inherit'],
    env: {
      ...process.env,
      CI: '1',
      EXPO_OFFLINE: '1',
      EXPO_NO_TELEMETRY: '1',
      EXPO_OVERRIDE_METRO_CONFIG: join(HERE, 'metro.config.js'),
      // The harness's settings are read as the page starts and not written into
      // the bundle, so one bundle draws every screen (`openScreen`).
      EXPO_NO_CLIENT_ENV_VARS: '1',
    },
  })
}

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2' }

/** Serves the bundle: a path that is no file is a screen's link, and gets the page. */
async function serve(webDir) {
  const page = readFileSync(join(webDir, 'index.html'))
  const server = createServer((request, response) => {
    const path = decodeURIComponent(new URL(request.url, 'http://localhost').pathname)
    const font = path.match(/^\/fonts\/(roboto|inter)-(\d00)\.woff2$/)
    const file = font
      ? join(FONT_FOLDERS[font[1]], '@fontsource', font[1], 'files', `${font[1]}-latin-${font[2]}-normal.woff2`)
      : join(webDir, path)
    if (!font && (!file.startsWith(webDir + sep) || !existsSync(file) || !statSync(file).isFile())) {
      response.setHeader('content-type', 'text/html')
      response.end(page)
      return
    }
    response.setHeader('content-type', TYPES[extname(file)] ?? 'application/octet-stream')
    // The app's frames have an origin of their own, and ask for the typeface too.
    response.setHeader('access-control-allow-origin', '*')
    createReadStream(file).pipe(response)
  })
  await new Promise((ready) => server.listen(0, '127.0.0.1', ready))
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => server.close() }
}

async function launchBrowser() {
  // A frame in a process of its own, as an extension's page would be, is laid
  // out at half its size at two pixels to the point.
  const args = ['--disable-features=IsolateSandboxedIframes']
  try {
    return await chromium.launch({ args })
  } catch (error) {
    // A machine without Playwright's own Chromium most often has Chrome.
    return await chromium.launch({ channel: 'chrome', args }).catch(() => {
      throw new Error(`no browser to draw in. Run \`npx playwright-core install chromium\`. ${String(error.message).split('\n')[0]}`)
    })
  }
}

// What a phone does and a page does not: no ring in a field that is being typed
// in, a field of many lines that grows with what is typed, and no scroll bars.
const PHONE_CSS =
  'input:focus,textarea:focus{outline:none}textarea{field-sizing:content}::-webkit-scrollbar{display:none}'

/** The typeface, under the name that `react-native-web` asks for first. */
const fontCss = (font) =>
  [400, 500, 600, 700, 800]
    .map((weight) => `@font-face{font-family:-apple-system;font-weight:${weight};src:url(/fonts/${font}-${weight}.woff2)}`)
    .join('')

async function openScreen(browser, base, screen, size) {
  const { width, height, insets, font } = SIZES[size]
  const context = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor: 2,
    hasTouch: true,
    reducedMotion: 'reduce',
    locale: 'en-US',
    timezoneId: 'UTC',
    // The app's frames run what it sends them whatever their pages' policy, as a phone's do.
    bypassCSP: true,
  })
  const page = await context.newPage()
  const devtools = await context.newCDPSession(page)
  await devtools.send('Emulation.setSafeAreaInsetsOverride', { insets })
  await page.clock.install({ time: OPENED_AT })
  await page.addInitScript(
    ({ env, keychain, css }) => {
      globalThis.process = { env }
      globalThis.__screens = { keychain }
      document.addEventListener('DOMContentLoaded', () => {
        const style = document.createElement('style')
        style.textContent = css
        document.head.append(style)
      })
    },
    {
      env: screen.app === 'real' ? {} : { EXPO_PUBLIC_VERIFY_HARNESS: '1', ...screen.env },
      keychain: screen.keychain ?? {},
      css: fontCss(font) + PHONE_CSS,
    },
  )
  return { context, page, link: `${base}${screen.path ?? '/'}` }
}

/** Opens one screen at one size, and takes its picture in each theme and its tree. */
async function captureScreen(browser, base, screen, size, options, outDir) {
  const taken = { shots: [], trees: [], failures: [], errors: [] }
  const { context, page, link } = await openScreen(browser, base, screen, size)
  const note = (text) => {
    if (!taken.errors.includes(text)) taken.errors.push(text)
  }
  page.on('console', (message) => message.type() === 'error' && note(message.text().slice(0, 400)))
  page.on('pageerror', (error) => note(String(error?.message ?? error).slice(0, 400)))
  try {
    await page.emulateMedia({ colorScheme: options.themes[0] })
    const phone = makePhone(page)
    try {
      await page.goto(link)
      await phone.sees(screen.opens ?? screen.shows)
      await screen.run?.(phone)
      if (screen.run) await phone.sees(screen.shows)
    } catch (error) {
      taken.failures.push(`${size}: ${String(error?.message ?? error).split('\n')[0]}`)
    }
    // A failed step still gets its picture: it shows where the phone was.
    await Promise.all(page.frames().map((frame) => frame.evaluate(() => document.fonts.ready.then(() => undefined))))
    if ((await page.evaluate(() => Date.now())) < PICTURED_AT) await page.clock.pauseAt(PICTURED_AT)
    await phone.settle()
    const tree = join(outDir, 'trees', `${screen.name}--${size}.yml`)
    writeFileSync(tree, `${await page.locator('body').ariaSnapshot()}\n`)
    taken.trees.push({ size, file: relative(outDir, tree) })
    for (const theme of options.themes) {
      await page.emulateMedia({ colorScheme: theme })
      await phone.settle()
      const file = join(outDir, 'shots', `${screen.name}--${size}-${theme}.png`)
      await page.screenshot({ path: file })
      taken.shots.push({ size, theme, file: relative(outDir, file) })
    }
  } catch (error) {
    taken.failures.push(`${size}: no picture: ${String(error?.message ?? error).split('\n')[0]}`)
  } finally {
    await context.close()
  }
  return taken
}

async function walk(browser, base, screens, options, outDir) {
  mkdirSync(join(outDir, 'shots'), { recursive: true })
  mkdirSync(join(outDir, 'trees'), { recursive: true })
  const run = {
    startedAt: new Date().toISOString(),
    options,
    screens: screens.map(({ name, group, covers = [] }) => ({ name, group, covers, shots: [], trees: [], failures: [], errors: [] })),
    uncovered: [],
  }
  const waiting = options.sizes.flatMap((size) => screens.map((screen, index) => ({ size, screen, index })))
  const total = waiting.length
  const taken = new Map()
  const worker = async () => {
    for (let next = waiting.shift(); next; next = waiting.shift()) {
      taken.set(`${next.index}|${next.size}`, await captureScreen(browser, base, next.screen, next.size, options, outDir))
      if (taken.size % 20 === 0) log(`  ${taken.size} of ${total}`)
    }
  }
  await Promise.all(Array.from({ length: options.jobs }, worker))
  // Put together in the list's order, whichever finished first.
  for (const [index, result] of run.screens.entries())
    for (const size of options.sizes) {
      const part = taken.get(`${index}|${size}`)
      for (const kind of ['shots', 'trees', 'failures']) result[kind].push(...part[kind])
      result.errors.push(...part.errors.filter((error) => !result.errors.includes(error)))
    }
  const covered = new Set(run.screens.filter((screen) => !screen.failures.length).flatMap((screen) => screen.covers))
  run.uncovered = routes(options.app).filter((route) => !covered.has(route))
  writeReport(outDir, run)

  const failed = run.screens.filter((screen) => screen.failures.length)
  log(`${run.screens.length} screens, ${failed.length} with a failed step.`)
  for (const screen of failed) log(`  ${screen.name}: ${screen.failures[0]}`)
  log(`open ${join(outDir, 'index.html')}`)
}

async function main() {
  const options = parseArgs(process.argv.slice(2))
  const screens = SCREENS.filter(({ name }) => !options.only || options.only.some((prefix) => name.startsWith(prefix)))
  if (!screens.length) fail('no screen has such a name')
  const stamp = new Date().toISOString().replace(/[:T]/g, '-').replace(/\..*/, '')
  const outDir = options.out ?? resolve(ROOT, '..', '.builddog-phone-screens', stamp)
  const webDir = options.web ?? mkdtempSync(join(tmpdir(), 'builddog-phone-'))
  let server = null
  let browser = null
  try {
    if (!existsSync(join(webDir, 'index.html'))) bundle(options.app, webDir)
    server = await serve(webDir)
    browser = await launchBrowser()
    log(`drawing ${screens.length} screens, writing to ${outDir}`)
    for (let number = 1; number <= options.passes; number += 1) {
      if (options.passes > 1) log(`pass ${number} of ${options.passes}`)
      await walk(browser, server.url, screens, options, join(outDir, `pass-${number}`))
    }
  } finally {
    await browser?.close()
    server?.close()
    if (!options.web) rmSync(webDir, { recursive: true, force: true })
  }
}

await main().catch((error) => fail(String(error?.message ?? error)))
