// Pages that take the whole window.
// What a screen is made of is said in ../screens.mjs.

import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { plantUsage } from '../plant.mjs'
import { startStranger } from '../ssh-stranger.mjs'
import { closeFreshApps, installExtension, openFreshApp, uninstallExtension } from '../ui.mjs'

async function openDogBots(ui) {
  await ui.settings('residents')
  const on = ui.page.getByRole('switch', { name: 'Dog bots' })
  if ((await on.getAttribute('aria-checked')) !== 'true') await on.click()
  await ui.click('Dog bots')
  await ui.waitFor(ui.page.getByRole('region', { name: 'Dog bots' }))
}

async function turnOffDogBots(ui) {
  await ui.settings('residents')
  const on = ui.page.getByRole('switch', { name: 'Dog bots' })
  if ((await on.getAttribute('aria-checked')) === 'true') await on.click()
  await ui.wait(300)
}

async function makeDogBot(ui) {
  await openDogBots(ui)
  await ui.page.getByRole('textbox', { name: 'Name', exact: true }).fill('Biscuit')
  await ui.click('Create')
  await ui.waitFor(ui.page.getByText("Couldn't open Biscuit"))
}

async function deleteDogBot(ui) {
  await ui.button(/^Biscuit /).click({ button: 'right' })
  await ui.page.getByRole('menuitem', { name: 'Delete' }).click()
  await ui.page.getByRole('dialog', { name: 'Delete Biscuit?' }).getByRole('button', { name: 'Delete' }).click()
  await ui.button(/^Biscuit /).waitFor({ state: 'hidden' })
  await turnOffDogBots(ui)
}

/** Two sessions that Claude Code saved in the project before BuildDog was installed. */
function plantSessions({ profile, project }) {
  const folder = join(profile, 'claude-config', 'projects', 'parser-kit')
  mkdirSync(folder, { recursive: true })
  const asked = ['Add a test for empty input', 'Explain what a span is for']
  for (const [index, prompt] of asked.entries()) {
    const sessionId = `00000000-0000-4000-8000-00000000000${index + 1}`
    const timestamp = new Date(Date.now() - (index + 1) * 86_400_000 - 3_600_000).toISOString()
    const shared = { sessionId, cwd: project, timestamp, isSidechain: false, version: '2.0.0' }
    const records = [
      { ...shared, type: 'user', uuid: `u-${index}`, parentUuid: null, message: { role: 'user', content: prompt } },
      {
        ...shared,
        type: 'assistant',
        uuid: `a-${index}`,
        parentUuid: `u-${index}`,
        message: { role: 'assistant', content: [{ type: 'text', text: 'Done.' }] },
      },
    ]
    writeFileSync(join(folder, `${sessionId}.jsonl`), records.map((record) => `${JSON.stringify(record)}\n`).join(''))
  }
}

const STRANGER_PORT = 42022
const STRANGER = `dev@127.0.0.1:${STRANGER_PORT}`
let stopStranger = () => {}

async function openUsage(ui, view) {
  await ui.home()
  await ui.command('usage.show')
  await ui.page.getByRole('radiogroup', { name: 'Usage view' }).getByRole('radio', { name: view }).click()
  await ui.wait(1000)
}

async function openDiagnostics(ui, tab) {
  await ui.openChat('reply')
  await ui.command('diagnostics.open')
  await ui.page.getByRole('dialog', { name: 'Performance diagnostics' }).getByRole('tab', { name: tab }).click()
  await ui.wait(800)
}

export default [
  {
    name: 'extensions',
    group: 'Pages',
    covers: ['component:ExtensionsPage'],
    run: async (ui) => {
      await ui.home()
      await ui.click('Extensions')
      await ui.wait(800)
    },
  },
  {
    name: 'extensions-catalogue',
    group: 'Pages',
    run: async (ui) => {
      await ui.home()
      await ui.click('Extensions')
      await ui.click('Browse catalogue')
      await ui.wait(1500)
    },
  },
  {
    name: 'usage',
    group: 'Pages',
    covers: ['component:UsageDashboard', 'tab:usage/cost'],
    run: async (ui) => {
      await ui.home()
      await ui.command('usage.show')
      await ui.wait(1000)
    },
  },
  {
    name: 'usage-spent',
    group: 'Pages',
    run: async (ui) => {
      plantUsage(ui.world)
      await openUsage(ui, 'Cost')
      await ui.page.getByRole('radio', { name: '90 days' }).click()
      await ui.click('Refresh usage')
      await ui.waitFor(ui.page.getByRole('region', { name: 'Breakdown' }))
      await ui.moveMouseAway()
    },
    after: (ui) => ui.page.getByRole('radio', { name: '30 days' }).click(),
  },
  {
    name: 'usage-tokens',
    group: 'Pages',
    covers: ['tab:usage/tokens'],
    run: (ui) => openUsage(ui, 'Tokens'),
    after: (ui) => openUsage(ui, 'Cost'),
  },
  {
    name: 'usage-limits',
    group: 'Pages',
    covers: ['tab:usage/limits'],
    run: (ui) => openUsage(ui, 'Limits'),
    after: (ui) => openUsage(ui, 'Cost'),
  },
  ...[
    ['memory', 'Memory'],
    ['rendering', 'Speed'],
    ['terminals', 'Terminals'],
    ['workspaces', 'Chats'],
    ['subsystems', 'Internals'],
  ].map(([id, tab]) => ({
    name: `diagnostics-${id}`,
    group: 'Pages',
    covers: [`tab:diagnostics/${id}`],
    run: (ui) => openDiagnostics(ui, tab),
    // It opens on the tab that it was last left on.
    after: (ui) => openDiagnostics(ui, 'Overview'),
  })),
  {
    name: 'diagnostics',
    group: 'Pages',
    covers: ['component:DiagnosticsOverlay', 'tab:diagnostics/overview'],
    run: async (ui) => {
      await ui.openChat('reply')
      await ui.command('diagnostics.open')
      await ui.wait(800)
    },
  },
  {
    // The page that an extension adds, opened from the list of extensions.
    name: 'extension-page',
    group: 'Pages',
    run: async (ui) => {
      await installExtension(ui)
      await ui.home()
      await ui.click('Extensions')
      await ui.click('Open Token overview')
      await ui.page.frameLocator('iframe').getByText('2 files have 109 tokens.').waitFor({ timeout: 10_000 })
    },
    after: uninstallExtension,
  },
  {
    name: 'dog-bots-new',
    group: 'Pages',
    covers: ['component:ResidentsPage'],
    run: async (ui) => {
      await openDogBots(ui)
      await ui.waitFor(ui.page.getByPlaceholder('What should it look after?'))
    },
    after: turnOffDogBots,
  },
  {
    // A dog bot that was made. Its computer is a container, which a plain
    // build cannot make, so its page says so in place of its chat.
    name: 'dog-bots-made',
    group: 'Pages',
    run: async (ui) => {
      await makeDogBot(ui)
      await ui.moveMouseAway()
    },
    after: deleteDogBot,
  },
  {
    name: 'dog-bots-menu',
    group: 'Pages',
    covers: ['menu:ResidentsList'],
    run: async (ui) => {
      await makeDogBot(ui)
      await ui.button(/^Biscuit /).click({ button: 'right' })
      await ui.waitFor(ui.page.getByRole('menuitem', { name: 'Delete' }))
    },
    after: async (ui) => {
      await ui.page.keyboard.press('Escape')
      await deleteDogBot(ui)
    },
  },
  {
    // A computer with no agent on it, past first-run setup.
    name: 'first-run-no-agent',
    group: 'First run',
    covers: ['component:FirstRunCliCard'],
    run: (ui) =>
      openFreshApp(ui, {
        name: 'no-agent',
        plant: ({ bin }) => rmSync(join(bin, 'opencode')),
        heading: 'Install an agent to start',
      }),
    after: closeFreshApps,
  },
  {
    // A person who used an agent before BuildDog, with no chats here yet.
    name: 'first-run-import',
    group: 'First run',
    covers: ['component:ConversationImportCard'],
    run: (ui) => openFreshApp(ui, { name: 'import', plant: plantSessions, heading: 'Bring your chats along' }),
    after: closeFreshApps,
  },
  {
    name: 'pair-device',
    group: 'Machines',
    covers: ['component:PairDeviceModal'],
    run: async (ui) => {
      await ui.settings('remote')
      await ui.click('Pair a device')
      await ui.waitFor(ui.page.getByRole('dialog', { name: 'Pair a device' }))
    },
  },
  {
    // ssh meets a machine for the first time, and asks whether to trust its key.
    name: 'ssh-new-machine',
    group: 'Machines',
    covers: ['component:SshPromptDialog'],
    needs: 'ssh',
    run: async (ui) => {
      stopStranger = await startStranger(STRANGER_PORT)
      await ui.settings('machines')
      await ui.click('Add an SSH machine')
      await ui.page.getByRole('combobox', { name: 'SSH host or alias' }).fill(STRANGER)
      await ui.press('Enter')
      await ui.waitFor(ui.page.getByRole('dialog').getByText(/^SHA256:/))
      // The toast that says the machine was added goes by itself.
      await ui.page.getByText(`Added ${STRANGER}`).first().waitFor({ state: 'hidden' })
    },
    after: async (ui) => {
      await ui.dismiss()
      stopStranger()
      await ui.settings('machines')
      await ui.click(`More for ${STRANGER}`)
      await ui.page.getByRole('menuitem', { name: /^Forget/ }).click()
      await ui.page
        .getByRole('dialog')
        .getByRole('button', { name: /^Forget/ })
        .click()
      await ui.button(`More for ${STRANGER}`).waitFor({ state: 'hidden' })
    },
  },
]
