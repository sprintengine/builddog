// The pane beside a chat.
// What a screen is made of is said in ../screens.mjs.

import { createServer } from 'node:http'

import { closeTool, installExtension, openPane, setStandIn, uninstallExtension } from '../ui.mjs'

const DEMO_PORT = 42023

async function moveChatTo(ui, engine) {
  await ui.button(/^Engine: /, { exact: false }).click()
  await ui.page.getByRole('radio', { name: engine, exact: true }).click()
  await ui.page.getByRole('option', { name: engine }).first().click()
  await ui.waitFor(ui.button(`Engine: ${engine}`))
}

// A page for the browser pane, served from this computer. The empty tab is not
// pictured, because it is named after nothing or after its blank page, by chance.
let demoSite = null

export async function openDemoPage(ui) {
  demoSite = createServer((_, response) => {
    response.setHeader('content-type', 'text/html')
    response.end('<title>parser-kit docs</title><body style="font: 16px sans-serif"><h1>parser-kit</h1><p>Read a line.')
  })
  await new Promise((resolve, reject) => demoSite.once('error', reject).listen(DEMO_PORT, '127.0.0.1', resolve))
  await ui.page.getByPlaceholder('Enter a URL').filter({ visible: true }).fill(`http://127.0.0.1:${DEMO_PORT}/`)
  await ui.press('Enter')
  await ui.waitFor(ui.page.getByRole('tab', { name: 'parser-kit docs' }))
}

export function closeDemoSite() {
  demoSite?.closeAllConnections()
  demoSite?.close()
  demoSite = null
}

export default [
  {
    name: 'pane-add-menu',
    group: 'Pane',
    covers: ['menu:WorkspacePaneAddMenu'],
    run: async (ui) => {
      await ui.openChat('reply')
      await ui.command('pane.add')
    },
  },
  ...['Browser', 'Terminal', 'Files', 'Diff', 'Git', 'Library'].map((label) => ({
    name: `pane-${label.toLowerCase()}`,
    group: 'Pane',
    covers: [`pane:${label.toLowerCase()}`, ...(label === 'Git' ? ['tab:git/changes'] : [])],
    run: async (ui) => {
      await ui.openChat('reply')
      await openPane(ui, label)
      if (label === 'Browser') await openDemoPage(ui)
      // The Git pane opens on the tab it was last left on.
      if (label === 'Git') await ui.page.getByRole('tab', { name: 'Changes' }).first().click()
    },
    after: async (ui) => {
      await closeTool(ui)
      closeDemoSite()
    },
  })),
  ...['Worktrees', 'Log', 'Stashes'].map((tab) => ({
    name: `pane-git-${tab.toLowerCase()}`,
    group: 'Pane',
    covers: [`tab:git/${tab.toLowerCase()}`],
    run: async (ui) => {
      await ui.openChat('reply')
      await openPane(ui, 'Git')
      await ui.page.getByRole('tab', { name: tab }).first().click({ timeout: 10_000 })
      await ui.wait(800)
    },
    after: closeTool,
  })),
  {
    // The shell ended on its own, and the pane says so and offers another.
    name: 'pane-terminal-ended',
    group: 'Pane',
    run: async (ui) => {
      await ui.openChat('reply')
      await openPane(ui, 'Terminal')
      await ui.page.getByRole('textbox', { name: 'Terminal input' }).focus()
      await ui.page.keyboard.type('exit')
      await ui.press('Enter')
      await ui.waitFor(ui.button('Start a new one'))
      await ui.moveMouseAway()
    },
    after: closeTool,
  },
  {
    // A chat that moves to another agent hands over a file of its messages,
    // and its line in the chat opens that file in the pane.
    name: 'pane-document',
    group: 'Pane',
    covers: ['pane:document'],
    run: async (ui) => {
      await setStandIn(ui, 'kimi', true)
      await ui.openChat('tool')
      await moveChatTo(ui, 'Kimi Code')
      await ui.click('Open file')
      await ui.waitFor(ui.page.getByText('This is the text of a conversation that another agent had'))
      await ui.moveMouseAway()
    },
    // No message went to the other agent, so moving back takes the move away.
    after: async (ui) => {
      await closeTool(ui)
      await ui.openChat('tool')
      await moveChatTo(ui, 'OpenCode').finally(() => setStandIn(ui, 'kimi', false))
    },
  },
  {
    // The panel of an extension that was installed from a folder.
    name: 'pane-extension',
    group: 'Pane',
    covers: ['pane:extension'],
    run: async (ui) => {
      await installExtension(ui)
      await ui.openChat('reply')
      await openPane(ui, 'Token count')
      // An artifact that is open in another tab keeps its frame too, out of view.
      const frame = ui.page.locator('iframe').filter({ visible: true }).contentFrame()
      await frame.getByText('src/lexer.ts has 84 tokens.').waitFor({ timeout: 10_000 })
    },
    after: async (ui) => {
      await closeTool(ui)
      await uninstallExtension(ui)
    },
  },
]
