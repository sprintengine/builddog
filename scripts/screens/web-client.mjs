// The web client in a window of the walked app's own Chromium, at the width of
// a phone or of a desktop browser. It is served by the built server
// (`npm run build:server`, `npm run build:web`) on a world of its own, so what
// it shows is a machine that a person reaches from a browser tab.

import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { prepareWorld, withinTime } from './profile.mjs'
import { makeUi, stopMotion, worldOf } from './ui.mjs'

const PHONE = [390, 844]
// The same port every time, because the pairing page shows the address.
const WEB_PORT = 42024
const START_MS = 60_000

// The one that runs: its process, how to ask it for a pairing link, its world,
// and whether it has its chat yet.
let server = null

const serverBundle = (root) => join(root, 'out', 'server', 'server.cjs')

/** Whether the walked checkout has the server and the web client built. */
export function webClientBuilt(root) {
  return existsSync(serverBundle(root)) && existsSync(join(root, 'out', 'web', 'index.html'))
}

/** The server, on a fresh world beside the walked app's. */
async function startServer(ui) {
  const { root, work } = await worldOf(ui)
  const at = join(dirname(work), 'web')
  rmSync(at, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  const world = prepareWorld(root, at)
  // The server reads no data directory but the one it is given.
  const env = Object.fromEntries(Object.entries(world.env).filter(([key]) => key !== 'BUILDDOG_USER_DATA_DIR'))
  const data = join(at, 'data')
  const child = spawn(
    process.execPath,
    [serverBundle(root), 'serve', '--data-dir', data, '--web', '--web-port', String(WEB_PORT)],
    { env, cwd: world.home, stdio: ['ignore', 'pipe', 'ignore'] },
  )
  server = { child, link: () => pairingLink(root, data, env), world, hasChat: false }
  const ready = new Promise((resolve, reject) => {
    let said = ''
    child.stdout.on('data', (chunk) => {
      said += chunk
      if (/"ready"/.test(said)) resolve()
    })
    child.once('error', reject)
    child.once('exit', (code) => reject(new Error(`the server exited (${code}) before it was ready`)))
  })
  await withinTime(ready, START_MS, 'starting the server')
}

function pairingLink(root, data, env) {
  const options = { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }
  return execFileSync(process.execPath, [serverBundle(root), 'pair', '--data-dir', data], options).trim()
}

/**
 * Opens a browser window on the web client and returns the screens' vocabulary
 * for it (ui.mjs). It starts the server first when none runs. `empty` asks for
 * one that has no chat and no project, as nobody has used it yet.
 */
export async function openWebClient(ui, { size = PHONE, paired = true, empty = false } = {}) {
  if (empty && server?.hasChat) {
    const gone = once(server.child, 'exit')
    stopWebClient()
    await gone
  }
  if (!server) await startServer(ui)
  const address = `http://127.0.0.1:${WEB_PORT}/`
  const page = await ui.openWindow(() =>
    ui.app.evaluate(({ BrowserWindow }, [width, height]) => {
      // A session of its own, as a browser that has never been here.
      const webPreferences = { partition: `screens-web-${Date.now()}`, sandbox: true }
      const window = new BrowserWindow({ width, height, useContentSize: true, frame: false, webPreferences })
      void window.loadURL('about:blank')
    }, size),
  )
  await page.goto(paired ? server.link() : address)
  if (paired) await page.waitForURL(address)
  await stopMotion(page)
  return makeUi(ui.app, page, server.world)
}

const CHAT = 'What should the parser do with an empty line?'

/** Opens the dialog that chooses a folder of the server, at the project. */
export async function openFolderDialog(tab) {
  await tab.click('Choose a project')
  await tab.page.getByRole('menuitem', { name: 'Open a folder…' }).click()
  const dialog = tab.page.getByRole('dialog', { name: 'Choose a folder' })
  // The first folder that it lists replaces what was typed before it came.
  await tab.waitFor(dialog.getByRole('button', { name: '..' }))
  await dialog.getByRole('textbox', { name: 'Folder path' }).fill(tab.world.project)
  await tab.press('Enter')
  await tab.waitFor(dialog.getByRole('button', { name: 'src' }))
}

/** Opens the server's one chat in a tab that shows New chat, and makes it the first time. */
export async function openWebChat(tab) {
  if (server.hasChat) {
    // A phone's width hides the chats behind a button, and a desktop's does not.
    if (await tab.button('Open sidebar').count()) await tab.click('Open sidebar')
    await tab.page.getByRole('treeitem').filter({ hasText: 'What should the parser' }).first().click()
  } else {
    await openFolderDialog(tab)
    await tab.click('Choose this folder')
    await tab.typeInComposer(CHAT)
    await tab.press('Enter')
    server.hasChat = true
  }
  await tab.waitFor(tab.page.getByRole('log').getByText('Turn 1.'))
}

/** Ends the server. The run closes the window that a screen returned. */
export function stopWebClient() {
  server?.child.kill()
  server = null
}

process.once('exit', stopWebClient)
