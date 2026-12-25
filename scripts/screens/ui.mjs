// The small vocabulary that the screen list is written in: run an app command,
// open a Settings section, open a chat, press a key, and capture the window.
// Each step waits for what it needs, so a screen fails with a message that
// says which step did not happen rather than a picture of the wrong thing.

const STEP_MS = 10_000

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

    /** Runs a command from the app's command registry, as its menu item or shortcut would. */
    async command(id) {
      await app.evaluate(({ BrowserWindow }, commandId) => {
        const win = BrowserWindow.getAllWindows().find((each) => {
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
      const [opened] = await Promise.all([app.waitForEvent('window', { timeout: STEP_MS }), step()])
      await opened.waitForLoadState('domcontentloaded')
      await stopMotion(opened)
      await opened.waitForTimeout(1500)
      return opened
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
  const window = await app.browserWindow(page)
  const base64 = await window.evaluate(async (win) => {
    const until = Date.now() + 3000
    let last = (await win.webContents.capturePage()).toPNG()
    while (Date.now() < until) {
      await new Promise((resolve) => setTimeout(resolve, 150))
      const next = (await win.webContents.capturePage()).toPNG()
      if (next.equals(last)) break
      last = next
    }
    return last.toString('base64')
  })
  return Buffer.from(base64, 'base64')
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
        '.cm-cursor{visibility:hidden!important}',
    )
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet]
  })
}

export async function setWindowSize(app, width, height) {
  await app.evaluate(
    ({ BrowserWindow }, [w, h]) => {
      const win = BrowserWindow.getAllWindows().find((each) => {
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
  await app.evaluate(({ nativeTheme }, value) => {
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
