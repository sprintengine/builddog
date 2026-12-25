// Every Settings section, and what opens over them.
// What a screen is made of is said in ../screens.mjs.

import { closeTool, openPane } from '../ui.mjs'

const SETTINGS_SECTIONS = [
  'general',
  'appearance',
  'sidebar',
  'chats',
  'shortcuts',
  'agents',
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
]
