// The pane beside a chat.
// What a screen is made of is said in ../screens.mjs.

import { closeTool, openPane } from '../ui.mjs'

export default [
  {
    name: 'pane-add-menu',
    group: 'Pane',
    run: async (ui) => {
      await ui.openChat('reply')
      await ui.command('pane.add')
    },
  },
  ...['Browser', 'Terminal', 'Files', 'Diff', 'Git', 'Library'].map((label) => ({
    name: `pane-${label.toLowerCase()}`,
    group: 'Pane',
    covers: [`pane:${label.toLowerCase()}`],
    run: async (ui) => {
      await ui.openChat('reply')
      await openPane(ui, label)
      // The Git pane opens on the tab it was last left on.
      if (label === 'Git') await ui.page.getByRole('tab', { name: 'Changes' }).first().click()
    },
    after: closeTool,
  })),
  ...['Worktrees', 'Log', 'Stashes'].map((tab) => ({
    name: `pane-git-${tab.toLowerCase()}`,
    group: 'Pane',
    run: async (ui) => {
      await ui.openChat('reply')
      await openPane(ui, 'Git')
      await ui.page.getByRole('tab', { name: tab }).first().click({ timeout: 10_000 })
      await ui.wait(800)
    },
    after: closeTool,
  })),
]
