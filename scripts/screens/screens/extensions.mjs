// The plugins and skills catalogue, which the Extensions page opens, and what
// opens over it. Each screen adds the repository that profile.mjs made, and
// removes it again, so that the catalogue's own tabs stay as they were.
// What a screen is made of is said in ../screens.mjs.

import { PLUGIN_REPOSITORY } from '../profile.mjs'

const dialog = (ui, name) => ui.page.getByRole('dialog', { name })

/** Adds the repository. The dialog stays open on what it found. */
async function addRepository(ui) {
  // Installing is offered for the project of the chat that is open.
  await ui.openChat('reply')
  await ui.click('Extensions')
  await ui.click('Browse plugins and skills')
  await ui.click('Add source')
  await ui.page.getByRole('menuitem', { name: 'Add skill source from GitHub…' }).click()
  const form = dialog(ui, 'Add a source from a git repository')
  await form.getByRole('textbox', { name: 'Repository address' }).fill(PLUGIN_REPOSITORY)
  await form.getByRole('button', { name: 'Add', exact: true }).click()
  await ui.waitFor(form.getByRole('button', { name: 'Done' }))
}

/** Closes the dialog that is open over the catalogue, and removes the repository. */
async function removeRepository(ui) {
  // Not Escape, which also leaves the catalogue once the dialog is closed.
  await ui.page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click()
  await removeSource(ui)
}

async function removeSource(ui) {
  await ui.click('More actions for git.example.com/acme/team-plugins')
  await ui.page.getByRole('menuitem', { name: 'Remove source' }).click()
  await ui.page
    .getByRole('dialog', { name: /^Remove/ })
    .getByRole('button', { name: /^Remove/ })
    .click()
  await ui.button('More actions for git.example.com/acme/team-plugins').waitFor({ state: 'hidden' })
}

export default [
  {
    name: 'extensions-add-source',
    group: 'Extensions',
    covers: ['component:AddSkillSourceModal'],
    run: addRepository,
    after: removeRepository,
  },
  {
    name: 'extensions-plugin',
    group: 'Extensions',
    covers: ['component:PluginDetailPane'],
    run: async (ui) => {
      await addRepository(ui)
      await ui.click('Done')
      await ui.click('Details for release-kit')
      await ui.waitFor(dialog(ui, 'release-kit').getByRole('button', { name: 'Install changelog' }))
    },
    after: removeRepository,
  },
  {
    name: 'extensions-skill',
    group: 'Extensions',
    covers: ['component:SkillPage'],
    run: async (ui) => {
      await addRepository(ui)
      await ui.click('Done')
      await ui.page.getByRole('radio', { name: 'Skills' }).click()
      await ui.click('Show details for changelog')
      // The skill's own page, once its file is read.
      await ui.waitFor(dialog(ui, 'changelog').getByRole('heading', { name: 'Changelog', level: 1 }))
    },
    after: removeRepository,
  },
  {
    name: 'extensions-skill-install-menu',
    group: 'Extensions',
    covers: ['menu:SkillPage'],
    run: async (ui) => {
      await addRepository(ui)
      await ui.click('Done')
      await ui.page.getByRole('radio', { name: 'Skills' }).click()
      await ui.click('Show details for changelog')
      await dialog(ui, 'changelog').getByRole('button', { name: 'Where to install it' }).click()
      await ui.waitFor(ui.page.getByRole('menuitem', { name: 'Install only in this project' }))
    },
    after: async (ui) => {
      await ui.page.keyboard.press('Escape')
      await removeRepository(ui)
    },
  },
  {
    name: 'extensions-source-menu',
    group: 'Extensions',
    covers: ['menu:SourceTabActions'],
    run: async (ui) => {
      await addRepository(ui)
      await ui.click('Done')
      await ui.click('More actions for git.example.com/acme/team-plugins')
      await ui.waitFor(ui.page.getByRole('menuitem', { name: 'Remove source' }))
    },
    after: async (ui) => {
      await ui.page.keyboard.press('Escape')
      await removeSource(ui)
    },
  },
]
