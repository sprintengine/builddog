// Projects: the page that makes one, a project before its first message, and
// the menu of its row in the sidebar.
// What a screen is made of is said in ../screens.mjs.

const NAME = 'Shop front'

const section = (ui) => ui.page.getByRole('region', { name: 'Projects', exact: true })
const row = (ui) => section(ui).getByRole('treeitem', { name: new RegExp(`^${NAME}`) })

async function openMaker(ui) {
  await ui.home()
  await section(ui).getByRole('button', { name: 'New project' }).click()
  await ui.waitFor(ui.page.getByRole('textbox', { name: 'Project name' }))
}

async function makeProject(ui) {
  await openMaker(ui)
  await ui.page.getByRole('textbox', { name: 'Project name' }).fill(NAME)
  await ui.page.getByRole('button', { name: 'Create', exact: true }).click()
  await ui.waitFor(ui.page.getByText('What should we build?'))
}

/** The other screens show a sidebar with no project in it. */
async function deleteProject(ui) {
  await ui.dismiss()
  await row(ui).click({ button: 'right' })
  await ui.page.getByRole('menuitem', { name: /^Delete/ }).click()
  await ui.page
    .getByRole('dialog')
    .getByRole('button', { name: /^Delete/ })
    .click()
  await row(ui).waitFor({ state: 'detached' })
}

export default [
  {
    name: 'project-new',
    group: 'Projects',
    covers: ['component:ProjectsPage'],
    run: openMaker,
  },
  ...['Color', 'Repository'].map((tab) => ({
    name: `project-new-${tab.toLowerCase()}`,
    group: 'Projects',
    run: async (ui) => {
      await openMaker(ui)
      await ui.page.getByRole('textbox', { name: 'Project name' }).fill(NAME)
      await ui.page.getByRole('radio', { name: tab }).click()
      await ui.waitFor(ui.page.getByRole('radio', { name: tab, checked: true }))
    },
  })),
  {
    name: 'project-empty',
    group: 'Projects',
    run: makeProject,
    after: deleteProject,
  },
  {
    name: 'project-menu',
    group: 'Projects',
    covers: ['menu:ProjectsSection'],
    run: async (ui) => {
      await makeProject(ui)
      await row(ui).click({ button: 'right' })
      await ui.waitFor(ui.page.getByRole('menuitem', { name: 'Rename' }))
    },
    after: deleteProject,
  },
]
