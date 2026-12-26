#!/usr/bin/env node
// Pictures of every shared component (src/renderer/src/components/ui/), in its
// variants, sizes and states, beside the walk of the app's screens (run.mjs).
//
//   npm run screens:components
//   npm run screens:components -- --only buttons,menus --themes dark
//   npm run screens:components -- --app ../other-checkout --passes 2 --out ../before
//
// The components are the real ones, drawn with the app's own stylesheet by a
// small page (components/gallery.tsx) that is built into a scratch folder and
// opened in headless Chromium. No build of the app is needed or changed, and
// nothing listens on a port. The first time, Chromium has to be fetched:
// `npx playwright-core install chromium`.
//
// What each component is shown as is in components/specimens/, a file for each
// family. `npm run lint` fails for a component that is in none
// (scripts/check-components.mjs).
//
// It writes what run.mjs writes, in the same places: a picture for each theme,
// the accessibility tree, results.json and index.html, under `pass-1` and so
// on. So `npm run screens:compare` compares two of them as it compares screens.
//
// Options:
//   --app <dir>     the checkout whose components to picture, with this
//                   checkout's specimens (default: this one). It needs its
//                   packages and no build
//   --out <dir>     where to write (default: ../.builddog-screens/components-<time>)
//   --passes <n>    picture everything n times (default 1). A comparison wants 2
//   --only a,b      families and components whose name starts with any of these
//   --themes light,dark
//   --chromium <path>   another Chromium than the one playwright-core fetched

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, extname, isAbsolute, join, relative, resolve } from 'node:path'
import { parseArgs } from 'node:util'

import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { chromium } from 'playwright-core'
import { build } from 'vite'

import { escapesOf } from './components/escapes.mjs'
import { writeReport } from './report.mjs'
import { stopMotion } from './ui.mjs'

const HERE = import.meta.dirname
const ROOT = resolve(HERE, '..', '..')
const ORIGIN = 'http://gallery.localhost'
const WINDOW = { width: 1000, height: 640 }
const MISSING = '\0gallery-missing'

const log = (message) => console.log(`[components] ${message}`)
const firstLine = (error) => String(error?.message ?? error).split('\n')[0]

function options() {
  const { values } = parseArgs({
    options: {
      app: { type: 'string', default: ROOT },
      out: { type: 'string' },
      passes: { type: 'string', default: '1' },
      only: { type: 'string' },
      themes: { type: 'string', default: 'light,dark' },
      chromium: { type: 'string' },
    },
  })
  const time = new Date().toISOString().replace(/[:T]/g, '-').replace(/\..*/, '')
  return {
    app: resolve(values.app),
    out: resolve(values.out ?? join(ROOT, '..', '.builddog-screens', `components-${time}`)),
    passes: Number(values.passes),
    only: values.only?.split(','),
    themes: values.themes.split(','),
    chromium: values.chromium,
  }
}

/**
 * What the specimens import from the app is `app`'s, whichever checkout the
 * specimens are of. An older one can lack a component. Its import then holds
 * nothing, so that only what draws it fails, and it reads as new.
 */
const appFiles = (app) => ({
  name: 'gallery-app-files',
  enforce: 'pre',
  resolveId(source, importer) {
    if (source === 'virtual:builddog-build-stamp') return MISSING
    if (!importer?.startsWith(join(HERE, 'components'))) return null
    // `@renderer` is the app's already, by the alias.
    const path = isAbsolute(source) ? relative(app, source) : relative(ROOT, resolve(dirname(importer), source))
    if (!/^(src|packages)[\\/]/.test(path)) return null
    const file = ['.ts', '.tsx', '/index.ts', ''].map((end) => join(app, path + end)).find((each) => existsSync(each))
    return file ?? MISSING
  },
  load: (id) => (id === MISSING ? 'export const buildStamp = null' : null),
})

async function buildGallery(app, outDir) {
  await build({
    configFile: false,
    logLevel: 'error',
    // The stylesheet finds the classes to make from here, as in the app's build.
    root: join(app, 'src/renderer'),
    publicDir: false,
    resolve: {
      alias: { '@renderer': join(app, 'src/renderer/src') },
      // The specimens can be another checkout's, and must not bring its React.
      dedupe: ['react', 'react-dom'],
    },
    define: { 'import.meta.env.STUDIO_CLIENT': JSON.stringify('web') },
    plugins: [appFiles(app), react(), tailwindcss()],
    build: {
      outDir,
      emptyOutDir: true,
      minify: false,
      cssCodeSplit: false,
      reportCompressedSize: false,
      chunkSizeWarningLimit: Infinity,
      rolldownOptions: {
        input: join(HERE, 'components/gallery.tsx'),
        shimMissingExports: true,
        output: { entryFileNames: 'gallery.js', assetFileNames: '[name][extname]' },
      },
    },
  })
  writeFileSync(
    join(outDir, 'index.html'),
    '<!doctype html><html lang="en"><meta charset="utf-8"><title>Components</title>' +
      '<link rel="stylesheet" href="/style.css"><div id="root"></div><script type="module" src="/gallery.js"></script>',
  )
}

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' }

/** A window that reads the built gallery from its folder. */
async function openWindow(browser, dir) {
  const context = await browser.newContext({ viewport: WINDOW, reducedMotion: 'reduce' })
  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url())
    if (url.origin !== ORIGIN) return route.abort()
    const path = url.pathname === '/' ? '/index.html' : url.pathname
    try {
      const contentType = TYPES[extname(path)] ?? 'application/octet-stream'
      await route.fulfill({ body: readFileSync(join(dir, path)), contentType })
    } catch {
      await route.fulfill({ status: 404 })
    }
  })
  const page = await context.newPage()
  page.setDefaultTimeout(5000)
  // Ages and dates read the same on every walk.
  await page.clock.setFixedTime('2026-01-15T10:00:00Z')
  await page.addInitScript(() => {
    // There is no app behind the window: every question to it waits for ever.
    const silent = new Proxy(function () {}, {
      get: (_target, key) => (typeof key === 'symbol' ? undefined : silent),
      apply: () => silent,
    })
    window.api = silent
  })
  return page
}

async function setTheme(page, theme) {
  await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' })
  await page.evaluate((mode) => {
    document.documentElement.dataset.theme = mode
    document.documentElement.dataset.mode = mode
  }, theme)
}

const CONTROL = 'button, a[href], input, textarea, select, [tabindex], [role]'

/** Puts hover or the keyboard's focus on every cell that asks for it, all at once, as the developer tools do. */
async function forceStates(page, cdp) {
  const cells = await page.locator('.gallery-cell[data-force]').all()
  if (!cells.length) return
  await page.evaluate(() => (document.documentElement.dataset.focusSource = 'keyboard'))
  await cdp.send('DOM.enable')
  await cdp.send('CSS.enable')
  const { root } = await cdp.send('DOM.getDocument', { depth: 0 })
  const force = async (selector, forcedPseudoClasses) => {
    const { nodeIds } = await cdp.send('DOM.querySelectorAll', { nodeId: root.nodeId, selector })
    for (const nodeId of nodeIds) await cdp.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses })
  }
  for (const cell of cells) {
    await cell.evaluate((element, control) => {
      const target = element.querySelector(element.dataset.forceOn ?? control)
      if (!target) throw new Error(`nothing to ${element.dataset.force} in a cell`)
      target.setAttribute('data-forced', element.dataset.force)
      // What a control is in is hovered with it, and holds the focus that it has.
      for (let up = target.parentElement; up !== element; up = up.parentElement)
        up.setAttribute('data-forced', `${element.dataset.force}-within`)
    }, CONTROL)
  }
  await force('[data-forced=hover], [data-forced=hover-within]', ['hover'])
  await force('[data-forced=focus]', ['focus', 'focus-visible', 'focus-within'])
  await force('[data-forced=focus-within]', ['focus-within'])
}

/**
 * Rounds a sheet's height up. Two pictures of different sizes cannot be
 * compared pixel by pixel, and a control that grew by one would make every
 * sheet that it is on read as changed all over.
 */
function evenHeight(page) {
  return page.locator('.gallery-sheet').evaluateAll((sheets) => {
    for (const sheet of sheets) {
      sheet.style.alignContent = 'start'
      sheet.style.minHeight = `${Math.ceil(sheet.offsetHeight / 100) * 100}px`
    }
  })
}

async function take(page, step) {
  const named = (name) => page.locator(`[aria-label=${JSON.stringify(name)}], :text-is(${JSON.stringify(name)})`).last()
  if (step.hover) await named(step.hover).hover()
  if (step.click) await named(step.click).click()
  if (step.press) await page.keyboard.press(step.press)
  await page.waitForTimeout(300)
}

/** Each child that passes the edge of what holds it, by the cell that it is in. */
async function escapes(page, specimen) {
  return page.evaluate(
    ({ source, sheet }) => {
      const escapesOf = new Function(`return ${source}`)()
      const roots = sheet ? [...document.querySelectorAll('.gallery-cell')] : [document.body]
      return roots.flatMap((root) => {
        const label = root.previousElementSibling?.textContent
        return escapesOf(root).map((line) => (label ? `${label}: ${line}` : line))
      })
    },
    { source: escapesOf.toString(), sheet: !specimen.steps },
  )
}

/** The picture, once two in a row are the same: a highlighter or a menu can still be on its way. */
async function settledPicture(shown) {
  let last = await shown.screenshot()
  for (let tries = 0; tries < 15; tries += 1) {
    await new Promise((done) => setTimeout(done, 100))
    const next = await shown.screenshot()
    if (next.equals(last)) break
    last = next
  }
  return last
}

async function picture(browser, dir, specimen, pass, themes) {
  const name = `component-${specimen.family}-${specimen.name}`
  const size = specimen.steps ? 'page' : 'sheet'
  const result = {
    name,
    group: `Components: ${specimen.family}`,
    covers: specimen.covers,
    shots: [],
    trees: [],
    failures: [],
    errors: [],
  }
  // Each gets a window of its own, so nothing that one opened or stored shows in the next.
  const page = await openWindow(browser, dir)
  const took = (text) => {
    const error = text.slice(0, 400)
    if (!result.errors.includes(error)) result.errors.push(error)
  }
  page.on('console', (message) => message.type() === 'error' && took(message.text()))
  page.on('pageerror', (error) => took(firstLine(error)))
  try {
    await page.goto(`${ORIGIN}/?show=${specimen.name}`)
    await stopMotion(page)
    await setTheme(page, themes[0])
    await page.evaluate(() => document.fonts.ready)
    for (const step of specimen.steps ?? []) await take(page, step)
    const cdp = await page.context().newCDPSession(page)
    if (!specimen.steps) await forceStates(page, cdp)
    await evenHeight(page)
    result.failures.push(...(await escapes(page, specimen)))
    const tree = join(pass.outDir, 'trees', `${name}--${size}.yml`)
    writeFileSync(tree, `${await page.locator('body').ariaSnapshot()}\n`)
    result.trees.push({ size, file: relative(pass.outDir, tree) })
    // A sheet is as long as what it holds.
    const shown = specimen.steps ? page : page.locator('.gallery-sheet')
    for (const theme of themes) {
      await setTheme(page, theme)
      const file = join(pass.outDir, 'shots', `${name}--${size}-${theme}.png`)
      writeFileSync(file, await settledPicture(shown))
      result.shots.push({ size, theme, file: relative(pass.outDir, file) })
    }
  } catch (error) {
    result.failures.push(firstLine(error))
  }
  // Why something was not drawn says more than the step that then missed it.
  result.failures.unshift(...(await page.evaluate(() => window.gallery?.failures ?? []).catch(() => [])))
  await page.context().close()
  return result
}

async function specimensOf(browser, dir) {
  const page = await openWindow(browser, dir)
  try {
    await page.goto(ORIGIN)
    return await page.evaluate(() => window.gallery.list)
  } finally {
    await page.context().close()
  }
}

async function main() {
  const { app, out, passes, only, themes, chromium: executablePath } = options()
  const dir = mkdtempSync(join(tmpdir(), 'builddog-components-'))
  const browser = await chromium.launch({ executablePath })
  try {
    log(`drawing the components of ${app}`)
    await buildGallery(app, dir)
    const specimens = (await specimensOf(browser, dir)).filter(
      ({ name, family }) => !only || only.some((prefix) => name.startsWith(prefix) || family.startsWith(prefix)),
    )
    for (let number = 1; number <= passes; number += 1) {
      const pass = { outDir: join(out, `pass-${number}`) }
      for (const folder of ['shots', 'trees']) mkdirSync(join(pass.outDir, folder), { recursive: true })
      const run = { startedAt: new Date().toISOString(), options: { app, only, themes }, screens: [], uncovered: [] }
      for (const specimen of specimens) run.screens.push(await picture(browser, dir, specimen, pass, themes))
      writeReport(pass.outDir, run)
      const failed = run.screens.filter((screen) => screen.failures.length)
      log(`pass ${number}: ${run.screens.length} specimens, ${failed.length} that failed.`)
      for (const screen of failed) log(`  ${screen.name}: ${screen.failures.join('; ')}`)
      log(`open ${join(pass.outDir, 'index.html')}`)
    }
  } finally {
    await browser.close()
    rmSync(dir, { recursive: true, force: true })
  }
}

await main()
