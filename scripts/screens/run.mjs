#!/usr/bin/env node
// Screenshots of every screen of the desktop app, for looking through by hand
// and for evaluations that check the screens against each other.
//
//   npm run build
//   npm run screens
//   npm run screens -- --only settings,palette --sizes m --themes dark
//
// It starts the built Electron app through Playwright's Electron driver, on a
// throwaway profile and home folder of its own (profile.mjs), so it never
// touches a running BuildDog or the machine's own chats. The chats it shows
// are made by the stand-in agent (seed.mjs), which answers without a model.
// Container screens use the machine's Docker and are skipped without it.
//
// Then it walks every screen in screens.mjs in each theme and window size,
// and walks first-run setup on a second, fresh profile. It writes, under
// `--out` (default: ../.builddog-screens/<time> beside the checkout):
//   shots/<screen>--<size>-<theme>.png
//   results.json   every screen, its pictures, its failed steps and the
//                  console errors it caused, and what no screen covers yet
//   index.html     the same, as a page to look through
//
// Options:
//   --only a,b      screens whose name starts with any of these
//   --sizes s,l     window sizes: xs 800×600 (the window's minimum), s 1024×700,
//                   m 1280×800, l 1440×900, xl 1920×1080
//   --themes light,dark
//   --no-setup      skip first-run setup
//
// Not run in CI or the nightly: it is for running by hand.

import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { setupSteps, uncovered } from './coverage.mjs'
import { launchApp, prepareWorld } from './profile.mjs'
import { writeReport } from './report.mjs'
import { SCREENS } from './screens.mjs'
import { seed } from './seed.mjs'
import { captureWindow, makeUi, setTheme, setWindowSize } from './ui.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const SIZES = { xs: [800, 600], s: [1024, 700], m: [1280, 800], l: [1440, 900], xl: [1920, 1080] }

function parseArgs(argv) {
  const options = { sizes: ['s', 'l'], themes: ['light', 'dark'], only: null, setup: true, out: null }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    const list = () =>
      argv[++i]
        .split(',')
        .map((each) => each.trim())
        .filter(Boolean)
    if (arg === '--out') options.out = resolve(argv[++i])
    else if (arg === '--only') options.only = list()
    else if (arg === '--sizes') options.sizes = list()
    else if (arg === '--themes') options.themes = list()
    else if (arg === '--no-setup') options.setup = false
    else fail(`unknown option: ${arg}`)
  }
  for (const size of options.sizes) if (!SIZES[size]) fail(`unknown size: ${size}`)
  for (const theme of options.themes) if (theme !== 'light' && theme !== 'dark') fail(`unknown theme: ${theme}`)
  return options
}

function fail(message) {
  console.error(`[screens] ${message}`)
  process.exit(1)
}

const log = (message) => console.log(`[screens] ${message}`)

// The first line of a Playwright error, and the locator that it was waiting for.
function describe(error) {
  const text = String(error?.message ?? error)
  const first = text.split('\n')[0]
  const waiting = text.match(/waiting for (.+)/)?.[1]
  return waiting ? `${first} (${waiting.trim()})` : first
}

function dockerRunning() {
  try {
    const env = { ...process.env, DOCKER_CONFIG: process.env.DOCKER_CONFIG ?? join(homedir(), '.docker') }
    execFileSync('docker', ['info', '--format', '{{.ServerVersion}}'], { env, stdio: 'ignore', timeout: 15_000 })
    return true
  } catch {
    return false
  }
}

function stamp() {
  return new Date().toISOString().replace(/[:T]/g, '-').replace(/\..*/, '')
}

/** Collects the console errors and page errors that happen while a screen is shown. */
function watchErrors(page) {
  let sink = null
  const take = (text) => {
    if (sink && !sink.includes(text)) sink.push(text)
  }
  page.on('console', (message) => {
    if (message.type() === 'error') take(message.text().slice(0, 400))
  })
  page.on('pageerror', (error) => take(String(error?.message ?? error).slice(0, 400)))
  return (errors) => {
    sink = errors
  }
}

async function dismissToasts(ui) {
  for (const button of await ui.page.getByRole('button', { name: 'Dismiss' }).filter({ visible: true }).all()) {
    await button.click().catch(() => {})
  }
}

async function waitForApp(ui) {
  await ui.button('Home').waitFor({ timeout: 60_000 })
  await ui.wait(3000)
  await dismissToasts(ui)
}

async function captureScreens(options, outDir, shotsDir, results) {
  const world = prepareWorld(ROOT, join(outDir, 'world'))
  const docker = dockerRunning()
  log(
    docker
      ? 'Docker is running: container screens are included.'
      : 'Docker is not running: container screens are skipped.',
  )
  const { app, page } = await launchApp(ROOT, world)
  const ui = makeUi(app, page)
  const errorsInto = watchErrors(page)
  try {
    await waitForApp(ui)
    log('making the chats with the stand-in agent')
    // A chat that could not be made fails only the screens that show it.
    await seed(ui, log).catch((error) => log(`could not make every chat: ${describe(error)}`))
    await dismissToasts(ui)

    const screens = SCREENS.filter(
      (screen) => !options.only || options.only.some((prefix) => screen.name.startsWith(prefix)),
    )
    for (const screen of screens) {
      results.push({
        name: screen.name,
        group: screen.group,
        covers: screen.covers ?? [],
        shots: [],
        failures: [],
        errors: [],
      })
    }
    for (const theme of options.themes) {
      for (const size of options.sizes) {
        await ui.dismiss()
        await setTheme(app, page, theme)
        await setWindowSize(app, ...SIZES[size])
        await ui.wait(800)
        log(`${theme}, ${size}: ${screens.length} screens`)
        for (const [index, screen] of screens.entries()) {
          const result = results.find((each) => each.name === screen.name)
          if (screen.needs === 'docker' && !docker) {
            result.skipped = 'Skipped: Docker is not running.'
            continue
          }
          errorsInto(result.errors)
          try {
            await screen.run(ui)
            await ui.wait(500)
          } catch (error) {
            result.failures.push(`${size} ${theme}: ${describe(error)}`)
          }
          // A failed step still gets its picture: it shows where the window was.
          try {
            const file = join(shotsDir, `${screen.name}--${size}-${theme}.png`)
            writeFileSync(file, await captureWindow(app))
            result.shots.push({ size, theme, file: relative(outDir, file) })
          } catch (error) {
            result.failures.push(`${size} ${theme}: no picture: ${String(error?.message ?? error).split('\n')[0]}`)
          }
          errorsInto(null)
          if (screen.after) await screen.after(ui).catch(() => {})
          await ui.dismiss()
          if ((index + 1) % 10 === 0) log(`  ${index + 1} of ${screens.length}`)
        }
      }
    }
  } finally {
    await app.close().catch(() => {})
  }
}

const SETUP_ADVANCE = ['Get started', 'Continue', 'Finish', 'Done', 'Skip']

/** First-run setup on a fresh profile: each step in each theme, then on to the next. */
async function captureSetup(options, outDir, shotsDir, results) {
  const world = prepareWorld(ROOT, join(outDir, 'world-first-run'), { firstRun: true })
  const { app, page } = await launchApp(ROOT, world)
  const ui = makeUi(app, page)
  const errorsInto = watchErrors(page)
  const result = { name: 'setup', group: 'First-run setup', covers: [], shots: [], failures: [], errors: [] }
  results.push(result)
  errorsInto(result.errors)
  try {
    await ui.button('Get started').waitFor({ timeout: 60_000 })
    await ui.wait(1000)
    for (let step = 1; step <= 20; step += 1) {
      // Each picture is named after the step's headline, such as setup-02-pick-your-agents.
      const headline = await page
        .locator('.setup-headline')
        .first()
        .innerText()
        .catch(() => '')
      const slug = headline
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
      for (const theme of options.themes) {
        await setTheme(app, page, theme)
        const file = join(shotsDir, `setup-${String(step).padStart(2, '0')}-${slug}--${theme}.png`)
        writeFileSync(file, await captureWindow(app))
        result.shots.push({
          size: headline.replace(/\s+/g, ' ') || `step ${step}`,
          theme,
          file: relative(outDir, file),
        })
      }
      let advanced = false
      for (const label of SETUP_ADVANCE) {
        const button = ui.button(label)
        if (await button.count()) {
          await button.click()
          advanced = true
          break
        }
      }
      // The last step has no button: it hands the window back by itself.
      await ui.wait(advanced ? 1200 : 3500)
      if (!(await page.locator('.setup-surface').count())) {
        // Every step was passed through, so every step is covered.
        result.covers = setupSteps(ROOT).map((id) => `setup:${id}`)
        break
      }
      if (!advanced) {
        result.failures.push(`step ${step}: no button that moves setup on`)
        break
      }
    }
  } catch (error) {
    result.failures.push(String(error?.message ?? error).split('\n')[0])
  } finally {
    errorsInto(null)
    await app.close().catch(() => {})
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2))
  if (!existsSync(join(ROOT, 'out', 'main'))) fail('there is no build. Run `npm run build` first.')
  const outDir = options.out ?? resolve(ROOT, '..', '.builddog-screens', stamp())
  const shotsDir = join(outDir, 'shots')
  mkdirSync(shotsDir, { recursive: true })
  log(`writing to ${outDir}`)

  const run = { startedAt: new Date().toISOString(), options, screens: [], uncovered: null }
  const wanted = SCREENS.some(
    (screen) => !options.only || options.only.some((prefix) => screen.name.startsWith(prefix)),
  )
  if (wanted) await captureScreens(options, outDir, shotsDir, run.screens)
  const onlySetup = options.only?.some((prefix) => 'setup'.startsWith(prefix))
  if (options.setup && (!options.only || onlySetup)) {
    log('first-run setup')
    await captureSetup(options, outDir, shotsDir, run.screens)
  }

  // A screen covers its parts once at least one of its pictures came from steps that all worked.
  const covered = new Set(
    run.screens.filter((screen) => screen.shots.length > screen.failures.length).flatMap((screen) => screen.covers),
  )
  run.uncovered = uncovered(ROOT, covered)
  writeReport(outDir, run)

  const failed = run.screens.filter((screen) => screen.failures.length)
  log(`${run.screens.length} screens, ${failed.length} with a failed step.`)
  for (const screen of failed) log(`  ${screen.name}: ${screen.failures[0]}`)
  log(`open ${join(outDir, 'index.html')}`)
}

await main()
