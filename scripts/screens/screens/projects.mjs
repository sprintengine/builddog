// Projects: the page that makes one, a project before its first message, the
// menu of its row in the sidebar, and its chat with the threads that do its work.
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

/**
 * A project whose agent (the stand-in) handed out three pieces of work: one
 * asks the person, one goes on for as long as the screen is up, and one saved a page.
 */
async function handOutWork(ui) {
  await makeProject(ui)
  await ui.typeInComposer(
    '!thread Pick a provider :: !question payment ;; Fix tax on gift cards :: !work 90 ;; Redesign the checkout :: !artifact page',
  )
  await ui.press('Enter')
  await ui.waitFor(question(ui))
  // The Work tab says it, or the counts above the composer while that is not on the screen.
  await ui.waitFor(ui.page.locator('[data-project-group=review], [data-project-count=review]').first())
}

const question = (ui) => ui.page.locator('[data-transcript-foot] [data-subagent-request]')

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
  {
    // Its threads by what the person has to do about them, and what one of them asks.
    name: 'project-chat',
    group: 'Projects',
    covers: ['pane:work'],
    run: handOutWork,
    after: deleteProject,
  },
  {
    // With its right side put away, the counts above the composer say how much goes on.
    name: 'project-side-hidden',
    group: 'Projects',
    run: async (ui) => {
      await handOutWork(ui)
      const hide = ui.page.getByRole('button', { name: 'Hide the right side' })
      if (await hide.isVisible()) await hide.click()
      await ui.waitFor(ui.page.locator('[data-project-count=waiting]'))
    },
    after: deleteProject,
  },
  {
    // What it does at set times, which its agent sets up when it is asked to.
    name: 'project-routines',
    group: 'Projects',
    covers: ['menu:ProjectRoutines'],
    run: async (ui) => {
      await makeProject(ui)
      await ui.typeInComposer('!routine Check the open pull requests :: 0 9 * * 1-5 :: Say which of them need work')
      await ui.press('Enter')
      await ui.page.getByRole('button', { name: 'Actions for Check the open pull requests' }).click()
      await ui.waitFor(ui.page.getByRole('menuitem', { name: 'Pause' }))
    },
    after: deleteProject,
  },
  {
    // The answer stays in the project's conversation, and the thread that asked is in the Work tab.
    name: 'project-thread',
    group: 'Projects',
    run: async (ui) => {
      await handOutWork(ui)
      await question(ui).getByText('Stripe').click()
      await question(ui).getByRole('button', { name: 'Answer' }).click()
      await ui.waitFor(ui.page.locator('[data-conversation-row-kind=subagentAnswer]'))
      await ui.page.getByRole('log').getByRole('button', { name: 'Fix tax on gift cards' }).first().click()
      await ui.waitFor(ui.page.getByRole('combobox', { name: 'Message Fix tax on gift cards' }))
    },
    after: deleteProject,
  },
]
