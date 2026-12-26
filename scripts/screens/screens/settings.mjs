// Every Settings section, and what opens over them.
// What a screen is made of is said in ../screens.mjs.

import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

import { plantSavedSessions, removeSavedSessions } from '../plant.mjs'
import { STAND_IN_CLAUDE, useClaudeCommand } from './chat.mjs'
import { closeTool, installExtension, openPane, uninstallExtension } from '../ui.mjs'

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

// The sections that are longer than the window, seen from their end.
const LONG_SECTIONS = ['appearance', 'chats', 'dictation', 'shortcuts', 'agents', 'worktrees', 'remote', 'advanced']

const toEnd = (ui) =>
  ui.page.evaluate(() => {
    const longest = [...document.querySelectorAll('*')]
      .filter((each) => /auto|scroll/.test(getComputedStyle(each).overflowY) && each.scrollHeight > each.clientHeight)
      .sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0]
    longest?.scrollTo(0, longest.scrollHeight)
  })

/** A menu, a picker or a form that opens from a button of a section, or from a row of the menu that it opens. */
const opened = ({ section, press, until, leave, ...screen }) => ({
  group: 'Settings',
  ...screen,
  run: async (ui) => {
    await ui.settings(section)
    if (section === 'modules') await ui.wait(2500)
    const [button, row] = [press].flat()
    await ui.click(button)
    if (row) await menuItem(ui, row).click()
    await ui.waitFor(until(ui))
    // A form that opened below the window's edge.
    await until(ui).first().scrollIntoViewIfNeeded()
    await ui.moveMouseAway()
  },
  ...(leave ? { after: leave } : {}),
})

const menuItem = (ui, name) => ui.page.getByRole('menuitem', { name })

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
      await ui.click('View')
      await ui.waitFor(dialog(ui, 'Open-source licences').locator('li button').first())
    },
  },
  {
    name: 'settings-agents-import',
    group: 'Settings',
    covers: ['component:ConversationImportSettings'],
    run: async (ui) => {
      plantSavedSessions(ui.world)
      await ui.settings('agents')
      await ui.click('Choose chats…')
      await ui.click('Choose them yourself')
      await ui.click('Choose chats in parser-kit')
      await ui.waitFor(ui.button('Import 2 chats'))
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
  ...LONG_SECTIONS.map((id) => ({
    name: `settings-${id}-end`,
    group: 'Settings',
    run: async (ui) => {
      await ui.settings(id)
      await toEnd(ui)
      await ui.wait(400)
    },
  })),
  {
    name: 'settings-search-none',
    group: 'Settings',
    run: async (ui) => {
      await ui.settings('general')
      await ui.page.getByPlaceholder('Search').filter({ visible: true }).first().fill('zzzz')
      await ui.waitFor(ui.page.getByText('No settings match “zzzz”'))
    },
  },
  {
    name: 'settings-theme-picker',
    group: 'Settings',
    run: async (ui) => {
      await ui.settings('appearance')
      await ui.page.getByRole('combobox', { name: 'Theme in light mode' }).click()
      await ui.waitFor(ui.page.getByRole('option', { name: 'Paper' }))
    },
  },
  opened({
    name: 'settings-font-picker',
    covers: ['menu:FontFamilyPicker'],
    section: 'appearance',
    press: /^Interface font/,
    until: (ui) => ui.page.getByRole('listbox', { name: 'Interface font' }),
  }),
  opened({
    name: 'settings-agent-details',
    section: 'agents',
    press: 'Claude Code details',
    until: (ui) => ui.page.getByRole('textbox', { name: 'Claude Code command override' }),
    leave: (ui) => ui.click('Claude Code details'),
  }),
  opened({
    name: 'settings-agents-add',
    covers: ['component:CustomAgentsSection'],
    section: 'agents',
    press: 'Add an agent',
    until: (ui) => ui.page.getByPlaceholder('Search for an agent'),
    leave: (ui) => ui.click('Close'),
  }),
  {
    // Only Claude Code and Codex can name chats, so there is no choice without one.
    name: 'settings-text-model',
    group: 'Settings',
    run: async (ui) => {
      await useClaudeCommand(ui, STAND_IN_CLAUDE, STAND_IN_CLAUDE)
      await ui.click(/^Text generation model/)
      await ui.waitFor(ui.page.getByRole('listbox', { name: 'Text generation model options' }))
      await ui.moveMouseAway()
    },
    after: async (ui) => {
      await ui.dismiss()
      await useClaudeCommand(ui, 'claude', 'Couldn’t find claude')
    },
  },
  opened({
    name: 'settings-shortcut-record',
    section: 'shortcuts',
    press: 'Change the Open settings shortcut',
    until: (ui) => ui.page.getByText('Press keys, Esc to cancel'),
  }),
  opened({
    name: 'settings-git-provider',
    section: 'git',
    press: 'GitHub details',
    until: (ui) => ui.page.getByText('Access token'),
    leave: (ui) => ui.click('GitHub details'),
  }),
  opened({
    name: 'settings-knowledge-menu',
    covers: ['menu:KnowledgeBaseChip'],
    section: 'knowledge',
    press: /^Set a knowledge base for/,
    until: (ui) => menuItem(ui, 'GitHub repository'),
  }),
  opened({
    name: 'settings-modules-install-menu',
    covers: ['menu:ModulesSettingsTab'],
    section: 'modules',
    press: 'Install',
    until: (ui) => menuItem(ui, 'As a development folder'),
  }),
  opened({
    name: 'settings-machine-menu',
    covers: ['menu:MachinesSettingsTab'],
    section: 'machines',
    press: 'More for This computer',
    until: (ui) => menuItem(ui, 'Agent CLIs on this machine'),
  }),
  opened({
    // Every way to let something in, from the one list of who has access.
    name: 'settings-access-menu',
    covers: ['menu:AccessList'],
    section: 'remote',
    press: 'Add',
    until: (ui) => menuItem(ui, 'Pair an app'),
  }),
  opened({
    name: 'settings-pair-app',
    covers: ['component:PairAppDialog'],
    section: 'remote',
    press: ['Add', 'Pair an app'],
    until: (ui) => ui.page.getByPlaceholder('release-bot'),
    leave: (ui) => ui.click('Cancel'),
  }),
  opened({
    name: 'settings-add-mcp-client',
    covers: ['component:AddMcpClientDialog'],
    section: 'remote',
    press: ['Add', 'Add an MCP client on this computer'],
    until: (ui) => ui.page.getByPlaceholder('editor'),
    leave: (ui) => ui.click('Cancel'),
  }),
  {
    // Two that are let in, each with what it may do and the way to take it back.
    name: 'settings-access-list',
    group: 'Settings',
    run: async (ui) => {
      await ui.settings('remote')
      await ui.click('Add')
      await menuItem(ui, 'Add an MCP client on this computer').click()
      await ui.page.getByPlaceholder('editor').fill('editor')
      await ui.click('Add client')
      await ui.click('Done')
      await ui.click('Add')
      await menuItem(ui, 'Pair an app').click()
      await ui.page.getByPlaceholder('release-bot').fill('release-bot')
      await ui.click('Make pairing code')
      await ui.click('Done')
      await ui.waitFor(ui.page.getByText('Waiting to pair'))
      await ui.moveMouseAway()
    },
    after: async (ui) => {
      await ui.click('Cancel')
      await ui.click('Remove access for editor')
      await ui.page.getByRole('dialog').getByRole('button', { name: 'Remove access' }).click()
      await ui.waitFor(ui.page.getByText('Nobody but you'))
    },
  },
  opened({
    name: 'settings-log-menu',
    covers: ['menu:LogSettingsTab'],
    section: 'advanced',
    press: 'More log actions',
    until: (ui) => menuItem(ui, 'Open log folder'),
  }),
  {
    // The question before something that does not come back: what goes, what stays.
    name: 'settings-log-clear',
    group: 'Settings',
    covers: ['component:confirmAction'],
    run: async (ui) => {
      await ui.settings('advanced')
      await ui.click('More log actions')
      await menuItem(ui, 'Clear log…').click()
      await ui.waitFor(dialog(ui, 'Clear the log?'))
    },
    after: (ui) => dialog(ui, 'Clear the log?').getByRole('button', { name: 'Cancel' }).click(),
  },
  {
    // A key that another command holds, with the question on the row.
    name: 'settings-shortcut-taken',
    group: 'Settings',
    run: async (ui) => {
      await ui.settings('shortcuts')
      await ui.click('Change the Open settings shortcut')
      await ui.page.keyboard.press('ControlOrMeta+K')
      await ui.waitFor(ui.button('Replace'))
    },
    after: (ui) => ui.page.getByRole('alert').getByRole('button', { name: 'Cancel' }).click(),
  },
  opened({
    name: 'settings-machines-learned-menu',
    covers: ['menu:LearnedPlaces'],
    section: 'machines',
    press: 'More for build-box',
    until: (ui) => ui.page.getByRole('menuitem').first(),
  }),
  {
    // The project's own worktrees, once its row is opened, and the menu of one.
    name: 'settings-worktrees-project',
    group: 'Settings',
    covers: ['menu:WorktreesSettingsTab'],
    run: async (ui) => {
      await ui.settings('worktrees')
      await ui.waitFor(ui.button('Measure every worktree again'))
      await ui.click('parser-kit')
      await ui.button(/^More for /, { exact: false }).click()
      await ui.waitFor(ui.page.getByRole('menu'))
    },
    after: async (ui) => {
      await ui.settings('worktrees')
      await ui.click('parser-kit')
    },
  },
  {
    // An extension that was installed, with its menu open.
    name: 'settings-modules-extension-menu',
    group: 'Settings',
    covers: ['menu:ExtensionRow'],
    run: async (ui) => {
      await installExtension(ui)
      await ui.click('More for Token count')
      await ui.waitFor(ui.page.getByRole('menuitem'))
    },
    after: async (ui) => {
      await ui.page.keyboard.press('Escape')
      await uninstallExtension(ui)
    },
  },
  {
    // The hosts of the person's own SSH configuration, offered for a new machine.
    name: 'settings-machines-ssh-hosts',
    group: 'Settings',
    covers: ['menu:SshMachinesSection'],
    run: async (ui) => {
      mkdirSync(join(ui.world.home, '.ssh'), { recursive: true })
      const hosts = ['build-box', 'gpu-box'].map(
        (name) => `Host ${name}\n  HostName ${name}.example.ts.net\n  User dev\n`,
      )
      writeFileSync(join(ui.world.home, '.ssh', 'config'), hosts.join('\n'))
      await ui.settings('machines')
      await ui.click('Add an SSH machine')
      await dialog(ui, 'Add an SSH machine').getByRole('combobox', { name: 'SSH host or alias' }).fill('b')
      await ui.waitFor(ui.page.getByRole('option', { name: /gpu-box|build-box/ }))
    },
    after: async (ui) => rmSync(join(ui.world.home, '.ssh'), { recursive: true, force: true }),
  },
]
