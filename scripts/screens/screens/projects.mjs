// Projects: the page that makes one, a project before its first message, the
// menu of its row in the sidebar, and its chat with the threads that do its work.
// What a screen is made of is said in ../screens.mjs.

import { rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const NAME = 'Shop front'

const svg = (body) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="256" height="256">${body}</svg>\n`
// Made-up pictures for the repository: one with a ground of its own, one with clear parts, and one that is no square.
const PICTURES = {
  'logo.svg': svg(
    '<path fill="#0f4c5c" d="M0 0h64v64H0z"/><path fill="#fb8b24" d="M12 26h40l-4 26H16z"/><path fill="none" stroke="#ffe5c2" stroke-width="4" d="M22 30v-8a10 10 0 0 1 20 0v8"/>',
  ),
  'favicon.svg': svg(
    '<path fill="#fff" d="M32 8 54 20v24L32 56 10 44V20z"/><path fill="#5f0f40" d="M32 18 45 25v14l-13 7-13-7V25z"/>',
  ),
  'poster.svg':
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 80" width="640" height="320"><path fill="#264653" d="M0 0h160v80H0z"/><circle cx="80" cy="40" r="26" fill="#e9c46a"/><path fill="#2a9d8f" d="M0 58h160v22H0z"/></svg>\n',
}

function plantPictures(ui) {
  for (const [name, text] of Object.entries(PICTURES)) writeFileSync(join(ui.world.project, name), text)
}
async function removePictures(ui) {
  for (const name of Object.keys(PICTURES)) rmSync(join(ui.world.project, name), { force: true })
}

/** The Picture tab, with every picture of the repository read. */
async function openPictures(ui) {
  plantPictures(ui)
  await openMaker(ui)
  await ui.page.getByRole('textbox', { name: 'Project name' }).fill(NAME)
  await ui.page.getByRole('radio', { name: 'Picture' }).click()
  for (const name of Object.keys(PICTURES)) await ui.waitFor(ui.page.getByRole('button', { name, exact: true }))
}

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
    // Its repository's pictures, one of them picked.
    name: 'project-new-picture',
    group: 'Projects',
    run: async (ui) => {
      await openPictures(ui)
      await ui.page.getByRole('button', { name: 'logo.svg', exact: true }).click()
      await ui.waitFor(ui.page.locator('[data-project-picture]').first())
    },
    after: removePictures,
  },
  {
    // Wherever its tile is drawn, and beside its other tools in one row of tabs.
    name: 'project-picture',
    group: 'Projects',
    run: async (ui) => {
      await openPictures(ui)
      await ui.page.getByRole('button', { name: 'logo.svg', exact: true }).click()
      await ui.page.getByRole('button', { name: 'Create', exact: true }).click()
      await ui.waitFor(ui.page.getByText('What should we build?'))
      await ui.typeInComposer('!thread Redesign the checkout :: !artifact page')
      await ui.press('Enter')
      await ui.waitFor(ui.page.locator('[data-project-group=review], [data-project-count=review]').first())
      for (const tool of ['Files', 'Git']) {
        await ui.page.getByRole('button', { name: 'Open a tab here' }).last().click()
        await ui.page
          .getByRole('menuitem', { name: new RegExp(`^${tool}`) })
          .first()
          .click()
        await ui.wait(1200)
      }
    },
    after: async (ui) => {
      await deleteProject(ui)
      await removePictures(ui)
    },
  },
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
    // Its agent edited a file, ran a command and started a thread: its words and the thread show, and its steps do not.
    name: 'project-chat-words',
    group: 'Projects',
    run: async (ui) => {
      await makeProject(ui)
      await ui.typeInComposer('!edit')
      await ui.press('Enter')
      await ui.waitFor(ui.page.getByText('I pretended to keep each token'))
      await ui.typeInComposer('!thread Redesign the checkout :: !artifact page')
      await ui.press('Enter')
      await ui.waitFor(ui.page.locator('[data-project-group=review], [data-project-count=review]').first())
    },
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
