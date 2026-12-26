// The small vocabulary that the screen list is written in: run an app command,
// open a Settings section, open a chat, press a key, and capture the window.
// Each step waits for what it needs, so a screen fails with a message that
// says which step did not happen rather than a picture of the wrong thing.

import { cpSync, existsSync, rmSync, symlinkSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { PROJECT_NAME, closeApp, launchApp, prepareWorld } from './profile.mjs'

const STEP_MS = 10_000
const HERE = dirname(fileURLToPath(import.meta.url))

// The app that a window belongs to, for a window of a second app (`openFreshApp`).
const APP_OF = new WeakMap()

export function makeUi(app, page, world = null) {
  page.setDefaultTimeout(STEP_MS)
  const ui = {
    app,
    page,
    /** The throwaway world the app runs in (profile.mjs): its `home`, `project` and `profile` folders. */
    world,
    /** The chats that `seed` made, by key, holding the text of each one's row in the sidebar. */
    chats: {},

    wait: (ms) => page.waitForTimeout(ms),

    /** Where the run's throwaway profile and project are, for a screen that puts a file there. */
    paths: () =>
      app.evaluate(({ app: electron }) => ({
        profile: electron.getPath('userData'),
        project: process.env.BUILDDOG_TEST_OPEN_DIR,
      })),

    /** Runs a command from the app's command registry, as its menu item or shortcut would. */
    async command(id) {
      await app.evaluate(({ BrowserWindow }, commandId) => {
        const win = BrowserWindow.getAllWindows().find((each) => {
          // A window that was just closed can still be listed.
          if (each.isDestroyed() || each.webContents.isDestroyed()) return false
          const url = each.webContents.getURL()
          return /index\.html/.test(url) && !/aux=/.test(url)
        })
        win?.webContents.send('app-menu:command', commandId)
      }, id)
      await page.waitForTimeout(400)
    },

    button: (name, options = {}) =>
      page
        .getByRole('button', { name, exact: options.exact ?? true })
        .filter({ visible: true })
        .first(),

    async click(name, options = {}) {
      await ui.button(name, options).click({ timeout: STEP_MS })
      await page.waitForTimeout(300)
    },

    async clickText(text, options = {}) {
      await page
        .getByText(text, { exact: options.exact ?? true })
        .filter({ visible: true })
        .first()
        .click({ timeout: STEP_MS })
      await page.waitForTimeout(300)
    },

    async press(keys) {
      await page.keyboard.press(keys)
      await page.waitForTimeout(300)
    },

    async waitFor(selectorOrLocator) {
      const locator = typeof selectorOrLocator === 'string' ? page.locator(selectorOrLocator) : selectorOrLocator
      await locator.filter({ visible: true }).first().waitFor({ timeout: STEP_MS })
    },

    /** Closes whatever is open over the window: menus, dialogs, the palette. */
    async dismiss() {
      for (let i = 0; i < 3; i += 1) await page.keyboard.press('Escape')
      await page.waitForTimeout(150)
    },

    /** Runs a step that asks for a folder, with `folder` as the one that the person picks. */
    async pickingFolder(folder, step) {
      const answer = (path) => app.evaluate((_electron, value) => (process.env.BUILDDOG_TEST_OPEN_DIR = value), path)
      await answer(folder)
      try {
        await step()
      } finally {
        await answer(world.project)
      }
    },

    async home() {
      await ui.dismiss()
      await ui.click('Home')
    },

    async settings(section) {
      await ui.dismiss()
      await ui.command('app.settings.open')
      const tab = page.locator(`#settings-tab-${section}`)
      await tab.click({ timeout: STEP_MS })
      // A section that an extension or module draws has a panel of its own
      // id, so the wait is for the tab to be the selected one.
      await page.waitForFunction(
        (id) => document.getElementById(id)?.getAttribute('aria-selected') === 'true',
        `settings-tab-${section}`,
        { timeout: STEP_MS },
      )
      await page.waitForTimeout(500)
    },

    /**
     * Runs a step that opens a window of its own, such as the diff window, and
     * returns that window. A screen whose `run` returns it is pictured there.
     */
    async openWindow(step) {
      const before = new Set(app.windows())
      await step()
      // A window can be replaced as it opens, so the wait is for one that stays.
      for (const until = Date.now() + STEP_MS; Date.now() < until; await page.waitForTimeout(200)) {
        const opened = app.windows().find((each) => !before.has(each))
        if (!opened) continue
        try {
          await opened.waitForLoadState('domcontentloaded')
          await stopMotion(opened)
          await opened.waitForTimeout(1500)
          return opened
        } catch (error) {
          if (!opened.isClosed()) throw error
        }
      }
      throw new Error('no window opened')
    },

    composer: () => page.locator('[data-composer-field] .cm-content').filter({ visible: true }).last(),

    async typeInComposer(text) {
      await ui.composer().click({ timeout: STEP_MS })
      await page.keyboard.type(text)
      await page.waitForTimeout(400)
    },

    /** The sidebar row of a chat that `seed` made. */
    chatRow(key) {
      const title = ui.chats[key]
      if (!title) throw new Error(`no seeded chat "${key}"`)
      // The sidebar shortens a long title, so the row is found by its first words.
      const start = title.split(' ').slice(0, 4).join(' ')
      return page.getByRole('treeitem').filter({ hasText: start }).filter({ visible: true }).first()
    },

    async openChat(key) {
      await ui.home()
      await ui.chatRow(key).click({ timeout: STEP_MS })
      await ui.waitFor('[data-composer-field]')
      await ui.moveMouseAway()
      await page.waitForTimeout(600)
    },

    /** Moves the pointer off the sidebar, so a row's hover card does not cover the screen. */
    async moveMouseAway() {
      const size = await page.evaluate(() => [window.innerWidth, window.innerHeight])
      await page.mouse.move(size[0] - 4, Math.round(size[1] / 2))
      await page.waitForTimeout(300)
    },

    /** Empties the message box, so that a draft typed for one screen does not show in the next. */
    async clearComposer() {
      await ui.composer().click({ timeout: STEP_MS })
      await page.keyboard.press('ControlOrMeta+A')
      await page.keyboard.press('Backspace')
      await page.waitForTimeout(200)
    },

    async newChat() {
      await ui.home()
      await ui.command('chat.new')
      await ui.waitFor('[data-composer-field]')
      await page.waitForTimeout(400)
    },

    async palette(text = '') {
      await ui.dismiss()
      await ui.command('commandPalette.open')
      if (text) await page.keyboard.type(text)
      await page.waitForTimeout(500)
    },
  }
  return ui
}

/**
 * The PNG of a window's contents, at the window's own size and scale. It waits
 * for the window to stop changing: two pictures in a row that are the same, or
 * the last one after three seconds. A menu that is still opening, or a list
 * that is still loading, would otherwise read as a change in the next run.
 */
export async function captureWindow(app, page) {
  await page.evaluate(markAges)
  const window = await (APP_OF.get(page) ?? app).browserWindow(page)
  const base64 = await window.evaluate(async (win) => {
    // A capture waits for the window's next frame. A window that draws none
    // would hold it for ever, so it is asked to draw and captured again.
    const capture = async () => {
      for (let attempt = 0; attempt < 5; attempt += 1) {
        const image = await Promise.race([
          win.webContents.capturePage(),
          new Promise((resolve) => setTimeout(() => resolve(null), 4000)),
        ])
        if (image) return image.toPNG()
        win.webContents.invalidate()
      }
      throw new Error('the window drew nothing to capture')
    }
    const until = Date.now() + 3000
    let last = await capture()
    while (Date.now() < until) {
      await new Promise((resolve) => setTimeout(resolve, 150))
      const next = await capture()
      if (next.equals(last)) break
      last = next
    }
    return last.toString('base64')
  })
  return Buffer.from(base64, 'base64')
}

// How long ago something was, which depends on how long the walk took to get
// here. The words keep their place and are not drawn (`stopMotion`'s sheet).
// A running time that ends a phrase, as in "Working · 12s", is drawn as a fixed
// one instead: without it the phrase would read as cut short. Every mark is made again on each pass, because a window
// keeps an element and gives it other words. It runs in the page.
export function markAges() {
  for (const old of document.querySelectorAll('[data-screen-age], [data-screen-age-as]')) {
    old.removeAttribute('data-screen-age')
    old.removeAttribute('data-screen-age-as')
    old.style.removeProperty('--screen-age-size')
  }
  const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  while (texts.nextNode()) {
    if (!/^\s*(now|just now|\d+\s?[smh]( ago)?)\s*$/i.test(texts.currentNode.data)) continue
    const element = texts.currentNode.parentElement
    if (!element) continue
    const endsAPhrase = (element.previousSibling?.data ?? '').endsWith('· ')
    if (endsAPhrase && /^\s*\d+\s?[smh]\s*$/i.test(texts.currentNode.data)) {
      element.style.setProperty('--screen-age-size', getComputedStyle(element).fontSize)
      element.setAttribute('data-screen-age-as', '8s')
    } else element.setAttribute('data-screen-age', '')
  }
}

/**
 * Stops motion in a window: animations end at once and the caret is not drawn.
 * It is a constructed stylesheet, because the app's content policy refuses a
 * style element that the page did not ship.
 */
export async function stopMotion(page) {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.evaluate(() => {
    const sheet = new CSSStyleSheet()
    sheet.replaceSync(
      '*,*::before,*::after{animation-duration:1ms!important;animation-delay:0s!important;' +
        'animation-iteration-count:1!important;transition-duration:0s!important;' +
        'transition-delay:0s!important;caret-color:transparent!important}' +
        '.cm-cursor{visibility:hidden!important}' +
        '[data-screen-age]{color:transparent!important}' +
        // A running time in the middle of a line is drawn as one fixed time.
        '[data-screen-age-as]{font-size:0!important}' +
        '[data-screen-age-as]::after{content:attr(data-screen-age-as);font-size:var(--screen-age-size)}' +
        // The live graphs in Diagnostics, whose line depends on the moment.
        'svg[role="img"]>polyline{visibility:hidden!important}',
    )
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet]
  })
}

export async function setWindowSize(app, width, height) {
  await app.evaluate(
    ({ BrowserWindow }, [w, h]) => {
      const win = BrowserWindow.getAllWindows().find((each) => {
        // A window that was just closed can still be listed.
        if (each.isDestroyed() || each.webContents.isDestroyed()) return false
        const url = each.webContents.getURL()
        return /index\.html/.test(url) && !/aux=/.test(url)
      })
      if (!win) return
      if (win.isFullScreen()) win.setFullScreen(false)
      if (win.isMaximized()) win.unmaximize()
      win.setContentSize(w, h)
      win.center()
    },
    [width, height],
  )
}

/**
 * Switches the window between light and dark. The app follows the system
 * theme by default, so both the window's own theme and the page's colour
 * scheme are set, and the switch waits until the page has repainted.
 */
export async function setTheme(app, page, mode) {
  await (APP_OF.get(page) ?? app).evaluate(({ nativeTheme }, value) => {
    nativeTheme.themeSource = value
  }, mode)
  await page.emulateMedia({ colorScheme: mode, reducedMotion: 'reduce' })
  await page.waitForFunction((value) => document.documentElement.dataset.mode === value, mode, { timeout: 10_000 })
  await page.waitForTimeout(300)
}

/** Opens a pane of the "+" menu beside the chat that is showing. */
export async function openPane(ui, kind) {
  await ui.command('pane.add')
  await ui.page
    .getByRole('menuitem', { name: new RegExp(`^${kind}`, 'i') })
    .first()
    .click({ timeout: 10_000 })
  await ui.wait(1200)
}

/**
 * Closes the tool that `openPane` opened. A tool is a tab beside the chat's
 * own, and one that is left open covers the chat for every screen after it.
 */
export async function closeTool(ui) {
  await ui.command('layout.tab.close')
  await ui.wait(300)
}

/** Closes every window but the main one. */
export async function closeOtherWindows(ui) {
  for (const window of ui.app.windows()) if (window !== ui.page) await window.close().catch(() => {})
}

/** The walked checkout, and the world that `prepareWorld` made for its app. */
export async function worldOf(ui) {
  const { root, home } = await ui.app.evaluate(({ app }) => ({ root: app.getAppPath(), home: process.env.HOME }))
  const work = dirname(home)
  return { root, work, bin: join(work, 'bin'), projects: join(work, 'projects') }
}

/**
 * Starts a second app on a fresh profile that is past first-run setup and has
 * no chats, and returns its window at the main window's size once it shows
 * `heading`. With `firstRun` it starts in first-run setup instead. `plant` puts
 * files in its world before it starts, and `closeFreshApps` ends it.
 */
export async function openFreshApp(ui, { name, plant, heading, firstRun = false }) {
  const { root, work } = await worldOf(ui)
  const at = join(dirname(work), name)
  rmSync(at, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  const world = prepareWorld(root, at, { firstRun })
  await plant({ ...world, bin: join(at, 'bin') })
  const { app, page } = await launchApp(root, world)
  APP_OF.set(page, app)
  freshApps.push(app)
  await stopMotion(page)
  await page.getByRole('heading', { name: heading }).waitFor({ timeout: 60_000 })
  // The app places its own window as it starts, so the size is set after that.
  const main = await ui.app.browserWindow(ui.page)
  const [shownWidth, shownHeight] = await main.evaluate((window) => window.getContentSize())
  // Setup opens in a window of its own size, smaller than the app's smallest,
  // so its small picture is at that one and its large picture is of a window
  // that the person made larger.
  const [width, height] = firstRun && shownWidth < SETUP_ENLARGED_FROM ? SETUP_SIZE : [shownWidth, shownHeight]
  await setWindowSize(app, width, height)
  await page.mouse.move(width - 4, Math.round(height / 2))
  await page.waitForTimeout(800)
  return page
}

/** `FIRST_RUN_SETUP_WINDOW_SIZE` (src/main/first-run-setup-window.ts). */
const SETUP_SIZE = [700, 470]
const SETUP_ENLARGED_FROM = 1200

const freshApps = []

export async function closeFreshApps() {
  for (const app of freshApps.splice(0)) await closeApp(app)
}

/**
 * Puts the stand-in agent on the app's PATH under another agent's name, or
 * takes it away, and has Settings look for the agents again.
 */
export async function setStandIn(ui, name, there) {
  const link = join((await worldOf(ui)).bin, name)
  if (there && !existsSync(link)) symlinkSync(resolve(HERE, '../../tests/docker/bin/opencode'), link)
  if (!there) rmSync(link, { force: true })
  await ui.settings('agents')
  await ui.click(/^Check every CLI/)
  const missing = ui.page.getByText(`Couldn’t find ${name}`).first()
  await missing.waitFor({ state: there ? 'hidden' : 'visible', timeout: STEP_MS })
}

const EXTENSION = 'Token count'

/** Installs the walk's own small extension (extension/) from a folder, as a person does in Settings. */
export async function installExtension(ui) {
  const { projects } = await worldOf(ui)
  const folder = join(projects, 'token-count')
  cpSync(join(HERE, 'extension'), folder, { recursive: true })
  await ui.settings('modules')
  // The folder picker is answered by this variable, with no dialog. It names the project for every other screen.
  await answerFolderPicker(ui, folder)
  try {
    await ui.click('Install')
    await ui.page.getByRole('menuitem', { name: 'From a folder' }).click()
    await ui.click('Approve and turn on')
    await ui.waitFor(ui.page.getByRole('switch', { name: new RegExp(EXTENSION) }))
  } finally {
    await answerFolderPicker(ui, join(projects, PROJECT_NAME))
  }
}

function answerFolderPicker(ui, folder) {
  return ui.app.evaluate((_electron, dir) => {
    process.env.BUILDDOG_TEST_OPEN_DIR = dir
  }, folder)
}

export async function uninstallExtension(ui) {
  await ui.settings('modules')
  await ui.click(EXTENSION)
  await ui.page
    .getByRole('dialog', { name: `${EXTENSION} details` })
    .getByRole('button', { name: 'Uninstall' })
    .click()
  const sure = ui.page.getByRole('dialog', { name: `Uninstall ${EXTENSION}?` })
  await sure.getByRole('button', { name: 'Uninstall' }).click()
  await ui.button(EXTENSION).waitFor({ state: 'hidden', timeout: STEP_MS })
}
