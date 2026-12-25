// What opens from the Git pane. The pane itself is pictured in pane.mjs.
// What a screen is made of is said in ../screens.mjs.

import { closeTool, openPane } from '../ui.mjs'

async function openChanges(ui) {
  await ui.openChat('reply')
  await openPane(ui, 'Git')
  await ui.page.getByRole('tab', { name: 'Changes' }).first().click()
}

const changedFile = (ui) => ui.page.getByRole('region', { name: /pane$/ }).getByText('lexer.ts').first()

export default [
  {
    name: 'git-change-menu',
    group: 'Git',
    run: async (ui) => {
      await openChanges(ui)
      await changedFile(ui).click({ button: 'right' })
      await ui.waitFor(ui.page.getByRole('menuitem', { name: /^New changelist/ }))
    },
    after: closeTool,
  },
  {
    name: 'git-new-changelist',
    group: 'Git',
    covers: ['component:ChangelistDialog'],
    run: async (ui) => {
      await openChanges(ui)
      await changedFile(ui).click({ button: 'right' })
      await ui.page.getByRole('menuitem', { name: /^New changelist/ }).click()
      const dialog = ui.page.getByRole('dialog', { name: 'New changelist' })
      await dialog.getByRole('textbox', { name: 'Name' }).fill('Token offsets')
      await ui.moveMouseAway()
    },
    after: async (ui) => {
      await ui.dismiss()
      await closeTool(ui)
    },
  },
]
