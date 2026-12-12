// The small vocabulary that the screen list is written in: run an app command,
// open a Settings section, open a chat, press a key, and capture the window.
// Each step waits for what it needs, so a screen fails with a message that
// says which step did not happen rather than a picture of the wrong thing.

const STEP_MS = 10_000

export function makeUi(app, page) {
  page.setDefaultTimeout(STEP_MS)
  const ui = {
    app,
    page,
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
      await page.keyboard.press('Meta+A')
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

/** The PNG of the main window's contents, at the window's own size and scale. */
export async function captureWindow(app) {
  const base64 = await app.evaluate(async ({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find((each) => {
      const url = each.webContents.getURL()
      return /index\.html/.test(url) && !/aux=/.test(url)
    })
    if (!win) throw new Error('no main window')
    return (await win.webContents.capturePage()).toPNG().toString('base64')
  })
  return Buffer.from(base64, 'base64')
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
  await page.emulateMedia({ colorScheme: mode })
  await page.waitForFunction((value) => document.documentElement.dataset.mode === value, mode, { timeout: 10_000 })
  await page.waitForTimeout(300)
}
