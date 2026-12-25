// Every Settings section, and what opens over them.
// What a screen is made of is said in ../screens.mjs.

import { resolve } from 'node:path'

import { plantSavedSessions, removeSavedSessions } from '../plant.mjs'
import { closeTool, openPane } from '../ui.mjs'

// An extension that asks for enough to need a review: its code runs on the
// machine, and it steps in on what agents do.
const SAMPLE_EXTENSION = resolve(import.meta.dirname, '../../../packages/extension-sdk/examples/tool-guard')

const dialog = (ui, name) => ui.page.getByRole('dialog', { name })

async function installMenu(ui, item) {
  await ui.settings('modules')
  // The catalogues are read when the page opens, and what they answer moves the list.
  await ui.wait(2500)
  await ui.click('Install')
  await ui.page.getByRole('menuitem', { name: item, exact: true }).click()
}

const SETTINGS_SECTIONS = [
  'general',
  'appearance',
  'sidebar',
  'chats',
  'dictation',
  'shortcuts',
  'agents',
  'residents',
  'browser',
  'worktrees',
  'git',
  'knowledge',
  'modules',
  'machines',
  'remote',
  'advanced',
]

export default [
  ...SETTINGS_SECTIONS.map((id) => ({
    name: `settings-${id}`,
    group: 'Settings',
    covers: [`settings:${id}`],
    run: (ui) => ui.settings(id),
  })),
  {
    // The one list of extensions, with the filter's menu open over it:
    // Installed, and a box for each catalogue.
    name: 'settings-modules-filter',
    group: 'Settings',
    run: async (ui) => {
      await ui.settings('modules')
      await ui.wait(2500)
      await ui.button(/^Filter extensions/, { exact: false }).click({ timeout: 10_000 })
      await ui.wait(400)
    },
  },
  {
    name: 'settings-search',
    group: 'Settings',
    run: async (ui) => {
      await ui.settings('general')
      await ui.page.getByPlaceholder('Search').filter({ visible: true }).first().fill('theme')
      await ui.wait(600)
    },
  },
  {
    // Settings opened from a chat whose pane is open: the page takes the
    // main area, and the chat's pane does not stand beside it.
    name: 'settings-over-pane',
    group: 'Settings',
    run: async (ui) => {
      await ui.openChat('reply')
      await openPane(ui, 'Files')
      await ui.settings('general')
    },
    after: async (ui) => {
      await ui.command('workspace.history.back')
      await closeTool(ui)
    },
  },
  {
    name: 'settings-shortcuts-reset',
    group: 'Settings',
    run: async (ui) => {
      await ui.settings('shortcuts')
      // Reset is offered only once a shortcut differs from its default.
      await ui.click('Remove the Toggle sidebar shortcut')
      await ui.click('Reset all keyboard shortcuts to defaults')
    },
    // Puts the removed shortcut back, so the next pass finds it again.
    after: (ui) => ui.click('Reset all'),
  },
  {
    name: 'settings-general-licences',
    group: 'Settings',
    covers: ['component:OpenSourceLicences'],
    run: async (ui) => {
      await ui.settings('general')
      await ui.click('Open-source licences')
      await ui.waitFor(dialog(ui, 'Open-source licences').locator('pre'))
    },
  },
  {
    name: 'settings-agents-import',
    group: 'Settings',
    covers: ['component:ConversationImportSettings'],
    run: async (ui) => {
      plantSavedSessions(ui.world)
      await ui.settings('agents')
      await ui.click('Choose conversations…')
      await ui.click('Choose them yourself')
      await ui.click('Choose sessions in parser-kit')
      await ui.waitFor(ui.button('Import 2 conversations'))
    },
    after: async (ui) => removeSavedSessions(ui.world),
  },
  {
    name: 'settings-worktrees-free-space',
    group: 'Settings',
    covers: ['component:WorktreesFreeSpaceDialog'],
    run: async (ui) => {
      await ui.settings('worktrees')
      // The dialog says what each choice frees, once the sizes are measured.
      await ui.waitFor(ui.button('Measure every worktree again'))
      await ui.click('Free up space…')
      await ui.waitFor(dialog(ui, 'Free up space'))
    },
  },
  {
    name: 'settings-modules-git-install',
    group: 'Settings',
    covers: ['component:GitInstallDialog'],
    run: async (ui) => {
      await installMenu(ui, 'From a git URL')
      const form = dialog(ui, 'Install from a git URL')
      await form.getByRole('textbox', { name: 'Git URL' }).fill('https://git.example.com/acme/notes.git#v2')
      await ui.waitFor(form.getByRole('button', { name: 'Install', disabled: false }))
    },
  },
  {
    // Installing from a folder opens the review of what the extension may do.
    name: 'settings-modules-review',
    group: 'Settings',
    covers: ['component:ApprovalReviewDialog'],
    run: async (ui) => {
      await ui.pickingFolder(SAMPLE_EXTENSION, async () => {
        await installMenu(ui, 'From a folder')
        await ui.waitFor(dialog(ui, 'Approve Tool guard?'))
      })
    },
    after: async (ui) => {
      // Not Escape, which also leaves Settings once the review is closed.
      await dialog(ui, 'Approve Tool guard?').getByRole('button', { name: 'Cancel' }).click()
      await ui.click('Tool guard')
      await dialog(ui, 'Tool guard details').getByRole('button', { name: 'Uninstall' }).click()
      await dialog(ui, 'Uninstall Tool guard?').getByRole('button', { name: 'Uninstall' }).click()
      await ui.button('More for Tool guard').waitFor({ state: 'hidden' })
    },
  },
  {
    name: 'settings-machines-add-ssh',
    group: 'Settings',
    covers: ['component:SshMachinesSection'],
    run: async (ui) => {
      await ui.settings('machines')
      await ui.click('Add an SSH machine')
      const form = dialog(ui, 'Add an SSH machine')
      await form.getByRole('combobox', { name: 'SSH host or alias' }).fill('build-box.example.ts.net')
      await form.getByRole('textbox', { name: 'Username' }).fill('dev')
      await ui.waitFor(form.getByRole('button', { name: 'Add machine', disabled: false }))
    },
  },
  {
    // A machine that another one shares, and that this one cannot open: why,
    // and what to set up. profile.mjs says where the machine comes from.
    name: 'settings-machines-learned',
    group: 'Settings',
    covers: ['component:LearnedPlaces'],
    run: async (ui) => {
      await ui.settings('machines')
      await ui.click('Show details for build-box')
      await ui.waitFor(dialog(ui, 'build-box').getByRole('button', { name: 'Try again' }))
    },
  },
]
