#!/usr/bin/env node
// Screenshots of every screen of the desktop app, for looking through by hand
// and for evaluations that check the screens against each other.
//
//   npm run build
//   npm run screens
//   npm run screens -- --only settings,palette --sizes m --themes dark
//   npm run screens -- --app ../other-checkout --passes 2 --out ../before
//
// It starts the built Electron app through Playwright's Electron driver, on a
// throwaway profile and home folder of its own (profile.mjs), so it never
// touches a running BuildDog or the machine's own chats. The chats it shows
// are made by the stand-in agent (seed.mjs), which answers without a model.
// Container screens use the machine's Docker and are skipped without it, and
// the web client's are skipped unless `npm run build:server` and
// `npm run build:web` made it.
//
// Then it walks every screen in screens.mjs in each theme and window size,
// and walks first-run setup on a second, fresh profile. It writes, under
// `--out` (default: ../.builddog-screens/<time> beside the checkout), a folder
// for each pass, `pass-1` and so on:
//   shots/<screen>--<size>-<theme>.png
//   trees/<screen>--<size>.yml   the accessibility tree: every control and
//                  text in the window, as a screen reader is told it
//   results.json   every screen, its pictures, its failed steps and the
//                  console errors it caused, and what no screen covers yet
//   index.html     the same, as a page to look through
//
// Two builds are compared by walking each of them and handing both folders to
// compare.mjs. `--app` walks another checkout's build with this checkout's
// screens, so a change to the screens never reads as a change to the app.
//
// Options:
//   --app <dir>     the built checkout to walk (default: this one)
//   --passes <n>    walk everything n times, each on a fresh profile (default 1).
//                   A comparison wants 2: what differs between two passes over
//                   one build is noise, and compare.mjs leaves it out
//   --only a,b      screens whose name starts with any of these
//   --sizes s,l     window sizes: xs 800×600 (the window's minimum), s 1024×700,
//                   m 1280×800, l 1440×900, xl 1920×1080
//   --themes light,dark
//   --no-setup      skip first-run setup
//   --shard 1/3     walk only the first of three equal parts, to split a walk
//                   over machines. First-run setup goes with the first part.
//                   Put each part's folder in one folder for compare.mjs
//   --world <dir>   where the throwaway profile, home and project go. Give each
//                   of two runs at once its own. The default is the same path
//                   every time, because the app shows paths, and a path that
//                   differs between two runs would read as a change
//
// On Linux without a display, run it under xvfb-run with a screen larger than
// the largest window: xvfb-run -a -s "-screen 0 1920x1200x24" npm run screens
//
// The nightly runs it on main and on the night before (nightly-screens.yml).

import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, networkInterfaces, tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { uncovered } from './coverage.mjs'
import { closeApp, launchApp, prepareWorld, withinTime } from './profile.mjs'
import { writeReport } from './report.mjs'
import { SCREENS } from './screens.mjs'
import { seed } from './seed.mjs'
import { captureWindow, makeUi, setTheme, setWindowSize, stopMotion } from './ui.mjs'
import { stopWebClient, webClientBuilt } from './web-client.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const SIZES = { xs: [800, 600], s: [1024, 700], m: [1280, 800], l: [1440, 900], xl: [1920, 1080] }

function parseArgs(argv) {
  const options = {
    app: ROOT,
    out: null,
    world: join(tmpdir(), 'builddog-screens'),
    passes: 1,
    only: null,
    sizes: ['s', 'l'],
    themes: ['light', 'dark'],
    setup: true,
    shard: [1, 1],
  }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    const list = () =>
      argv[++i]
        .split(',')
        .map((each) => each.trim())
        .filter(Boolean)
    if (arg === '--out') options.out = resolve(argv[++i])
    else if (arg === '--app') options.app = resolve(argv[++i])
    else if (arg === '--world') options.world = resolve(argv[++i])
    else if (arg === '--passes') options.passes = Number(argv[++i])
    else if (arg === '--only') options.only = list()
    else if (arg === '--sizes') options.sizes = list()
    else if (arg === '--themes') options.themes = list()
    else if (arg === '--shard') options.shard = argv[++i].split('/').map(Number)
    else if (arg === '--no-setup') options.setup = false
    else fail(`unknown option: ${arg}`)
  }
  if (!(options.passes >= 1)) fail('--passes takes a number of 1 or more')
  const [part, parts] = options.shard
  if (!(part >= 1 && part <= parts)) fail('--shard takes a part of a number, such as 1/3')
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

/** The app runs the system's own ssh first, and else the one on its PATH. */
function sshInstalled() {
  try {
    // ssh -V writes its version and connects to nothing.
    execFileSync('ssh', ['-V'], { stdio: 'ignore', timeout: 15_000 })
    return true
  } catch {
    return false
  }
}

/** Pairing is offered only on a machine whose own Tailscale interface is up. */
const onTailnet = () =>
  Object.values(networkInterfaces()).some((addresses) =>
    addresses.some(({ address }) => /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(address)),
  )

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

/** The accessibility tree of a window, as text. */
function accessibilityTree(page) {
  return page.locator('body').ariaSnapshot({ timeout: 10_000 })
}

/** The screens that `--only` names, or all of them, and of those this part's. */
function wantedScreens({ only, shard: [part, parts] }) {
  const named = SCREENS.filter((screen) => !only || only.some((prefix) => screen.name.startsWith(prefix)))
  const size = Math.ceil(named.length / parts)
  return named.slice((part - 1) * size, part * size)
}

// No screen takes a tenth of this. One that does has hung, and would hold the
// whole walk: the app is ended, and the walk goes on in a new one.
const SCREEN_LIMIT_MS = 4 * 60_000
const SETUP_LIMIT_MS = 8 * 60_000
// An app that hangs again and again is not walked to the end.
const MOST_RESTARTS = 3

/** The app on a new profile, with its chats made. */
async function startSeededApp(options) {
  const at = join(options.world, 'app')
  rmSync(at, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  const world = prepareWorld(options.app, at)
  const { app, page } = await launchApp(options.app, world)
  const ui = makeUi(app, page, world)
  const errorsInto = watchErrors(page)
  const prepare = async () => {
    await stopMotion(page)
    await waitForApp(ui)
    log('making the chats with the stand-in agent')
    // A chat that could not be made fails only the screens that show it.
    await seed(ui, log).catch((error) => log(`could not make every chat: ${describe(error)}`))
    await dismissToasts(ui)
  }
  try {
    await withinTime(prepare(), SCREEN_LIMIT_MS, 'starting the app')
  } catch (error) {
    await closeApp(app)
    throw error
  }
  return { app, page, ui, errorsInto }
}

async function resize({ app, ui }, size) {
  await ui.dismiss()
  await setWindowSize(app, ...SIZES[size])
  await ui.wait(800)
}

/** Opens one screen at one size, and takes its picture in each theme and its tree. */
async function captureScreen({ app, page, ui, errorsInto }, screen, size, result, options, pass) {
  const { outDir, shotsDir, treesDir } = pass
  errorsInto(result.errors)
  // The window the screen is in: its own when it opened one, else the main one.
  let shown = page
  try {
    await setTheme(app, page, options.themes[0])
    await dismissToasts(ui)
    shown = (await screen.run(ui)) ?? page
    await ui.wait(300)
  } catch (error) {
    result.failures.push(`${size}: ${describe(error)}`)
  }
  // A failed step still gets its picture: it shows where the window was.
  try {
    const tree = join(treesDir, `${screen.name}--${size}.yml`)
    writeFileSync(tree, `${await accessibilityTree(shown)}\n`)
    result.trees.push({ size, file: relative(outDir, tree) })
    // The screen stays as it is while the theme changes under it.
    for (const theme of options.themes) {
      await setTheme(app, shown, theme)
      const file = join(shotsDir, `${screen.name}--${size}-${theme}.png`)
      writeFileSync(file, await captureWindow(app, shown))
      result.shots.push({ size, theme, file: relative(outDir, file) })
    }
  } catch (error) {
    result.failures.push(`${size}: no picture: ${String(error?.message ?? error).split('\n')[0]}`)
  }
  errorsInto(null)
  if (shown !== page) await shown.close().catch(() => {})
  if (screen.after)
    await screen.after(ui).catch((error) => log(`  ${screen.name} was not put back: ${describe(error)}`))
  await ui.dismiss()
}

async function captureScreens(options, screens, pass) {
  const docker = dockerRunning()
  log(
    docker
      ? 'Docker is running: container screens are included.'
      : 'Docker is not running: container screens are skipped.',
  )
  for (const screen of screens) {
    pass.results.push({
      name: screen.name,
      group: screen.group,
      covers: screen.covers ?? [],
      shots: [],
      trees: [],
      failures: [],
      errors: [],
    })
  }
  let running = await startSeededApp(options)
  let restarts = 0
  try {
    for (const size of options.sizes) {
      await resize(running, size)
      log(`${size}: ${screens.length} screens`)
      for (const [index, screen] of screens.entries()) {
        const result = pass.results.find((each) => each.name === screen.name)
        if (screen.needs === 'docker' && !docker) {
          result.skipped = 'Skipped: Docker is not running.'
          continue
        }
        if (screen.needs === 'ssh' && !sshInstalled()) {
          result.skipped = 'Skipped: ssh is not installed.'
          continue
        }
        if (screen.needs === 'tailnet' && !onTailnet()) {
          result.skipped = 'Skipped: Tailscale is not running.'
          continue
        }
        if (screen.needs === 'web' && !webClientBuilt(options.app)) {
          result.skipped = 'Skipped: the web client is not built (npm run build:server, npm run build:web).'
          continue
        }
        const taking = captureScreen(running, screen, size, result, options, pass)
        try {
          await withinTime(taking, SCREEN_LIMIT_MS, 'the screen')
        } catch (error) {
          // The app is gone or stuck. Its own steps end once it is closed.
          taking.catch(() => {})
          result.failures.push(`${size}: ${describe(error)}`)
          log(`  ${screen.name}: ${describe(error)}. Starting the app again.`)
          await closeApp(running.app)
          restarts += 1
          if (restarts > MOST_RESTARTS) throw new Error(`the app had to be started again ${restarts} times`)
          running = await startSeededApp(options)
          await resize(running, size)
        }
        if ((index + 1) % 10 === 0) log(`  ${index + 1} of ${screens.length}`)
      }
    }
  } finally {
    stopWebClient()
    await closeApp(running.app)
  }
}

const SETUP_ADVANCE = ['Get started', 'Continue', 'Finish', 'Done', 'Skip']

/** First-run setup on a fresh profile: each step in each theme, then on to the next. */
async function captureSetup(options, pass) {
  const { outDir, shotsDir, treesDir, results } = pass
  const world = prepareWorld(options.app, join(options.world, 'first-run'), { firstRun: true })
  const { app, page } = await launchApp(options.app, world)
  const ui = makeUi(app, page)
  const errorsInto = watchErrors(page)
  const result = { name: 'setup', group: 'First-run setup', covers: [], shots: [], trees: [], failures: [], errors: [] }
  results.push(result)
  errorsInto(result.errors)
  // A setup that hangs ends with its app: the step it was at then fails.
  const limit = setTimeout(() => void closeApp(app), SETUP_LIMIT_MS)
  try {
    await stopMotion(page)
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
      const name = `setup-${String(step).padStart(2, '0')}-${slug}`
      const tree = join(treesDir, `${name}.yml`)
      writeFileSync(tree, `${await accessibilityTree(page)}\n`)
      result.trees.push({ size: slug, file: relative(outDir, tree) })
      // The last step has no button and goes by itself, so there is time for one theme.
      const buttons = await Promise.all(SETUP_ADVANCE.map((label) => ui.button(label).count()))
      const themes = buttons.some(Boolean) ? options.themes : options.themes.slice(0, 1)
      for (const theme of themes) {
        await setTheme(app, page, theme)
        const file = join(shotsDir, `${name}--${theme}.png`)
        writeFileSync(file, await captureWindow(app, page))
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
      if (!(await page.locator('.setup-surface').count())) break
      if (!advanced) {
        result.failures.push(`step ${step}: no button that moves setup on`)
        break
      }
    }
  } catch (error) {
    result.failures.push(String(error?.message ?? error).split('\n')[0])
  } finally {
    clearTimeout(limit)
    errorsInto(null)
    await closeApp(app)
  }
}

/**
 * Empties the world for a run, and marks it as this run's. A folder that no run
 * made is refused, and so is one that a run is using now.
 */
function claimWorld(dir) {
  const mark = join(dir, 'run.pid')
  if (existsSync(dir)) {
    if (!existsSync(mark)) fail(`${dir} is not a folder that a run made. Name another with --world.`)
    const pid = Number(readFileSync(mark, 'utf8'))
    if (pid !== process.pid && alive(pid)) fail(`another run is using ${dir}. Name another folder with --world.`)
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
  mkdirSync(dir, { recursive: true })
  writeFileSync(mark, String(process.pid))
}

function alive(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

async function walk(options, outDir) {
  const pass = { outDir, shotsDir: join(outDir, 'shots'), treesDir: join(outDir, 'trees'), results: [] }
  mkdirSync(pass.shotsDir, { recursive: true })
  mkdirSync(pass.treesDir, { recursive: true })
  claimWorld(options.world)

  const run = { startedAt: new Date().toISOString(), options, screens: pass.results, uncovered: null }
  const wanted = wantedScreens(options)
  // A walk that had to stop still reports the screens that it reached.
  if (wanted.length)
    await captureScreens(options, wanted, pass).catch((error) => {
      log(`the walk stopped: ${describe(error)}`)
      process.exitCode = 1
    })
  const onlySetup = options.only?.some((prefix) => 'setup'.startsWith(prefix))
  if (options.setup && options.shard[0] === 1 && (!options.only || onlySetup)) {
    log('first-run setup')
    await captureSetup(options, pass)
  }

  // A screen covers its parts once at least one of its pictures came from steps that all worked.
  const covered = new Set(
    run.screens.filter((screen) => screen.shots.length > screen.failures.length).flatMap((screen) => screen.covers),
  )
  run.uncovered = uncovered(options.app, covered)
  writeReport(outDir, run)

  const failed = run.screens.filter((screen) => screen.failures.length)
  log(`${run.screens.length} screens, ${failed.length} with a failed step.`)
  for (const screen of failed) log(`  ${screen.name}: ${screen.failures[0]}`)
  log(`open ${join(outDir, 'index.html')}`)
}

async function main() {
  const options = parseArgs(process.argv.slice(2))
  if (!existsSync(join(options.app, 'out', 'main')))
    fail(`${options.app} has no build. Run \`npm run build\` there first.`)
  const outDir = options.out ?? resolve(ROOT, '..', '.builddog-screens', stamp())
  log(`walking ${options.app}, writing to ${outDir}`)
  for (let number = 1; number <= options.passes; number += 1) {
    if (options.passes > 1) log(`pass ${number} of ${options.passes}`)
    await walk(options, join(outDir, `pass-${number}`))
  }
}

await main()
