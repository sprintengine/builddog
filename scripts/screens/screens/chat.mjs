// Chats with the stand-in agent, and what opens over them.
// What a screen is made of is said in ../screens.mjs.

import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { git } from '../profile.mjs'
import { deleteChat, startChat } from '../seed.mjs'

// Not among the stand-ins in tests/docker/bin: those are on the PATH of the test
// containers, where Claude Code is not installed.
export const STAND_IN_CLAUDE = resolve(fileURLToPath(import.meta.url), '../../bin/claude')

/**
 * A screen of a chat that no other screen has. The chat is made from
 * `message` in `run` and deleted in `after`, so that the sidebar of the next
 * screen lists only the chats that seed.mjs made.
 */
export function ownChat({ message, until, engine, before, show, leave, after, ...screen }) {
  return {
    group: 'Chat',
    ...screen,
    run: async (ui) => {
      await before?.(ui)
      await startChat(ui, message, { until, engine })
      await show(ui)
    },
    after: async (ui) => {
      try {
        await leave?.(ui)
        await deleteChat(ui, message)
      } finally {
        await after?.(ui)
      }
    },
  }
}

export const showsText = (text) => (ui) => ui.waitFor(ui.page.getByText(text))

/**
 * Which program BuildDog runs for Claude Code, set in Settings as a person
 * would. Only the few screens that OpenCode cannot make need the stand-in for
 * it, so it is not on the PATH, where it would show in every list of agents.
 */
export async function useClaudeCommand(ui, command, readyText) {
  const { page } = ui
  await ui.settings('agents')
  await ui.click('Claude Code details')
  const field = page.getByRole('textbox', { name: 'Claude Code command override' })
  await field.fill(command)
  await field.press('Enter')
  await page.getByText(readyText).filter({ visible: true }).first().waitFor({ timeout: 20_000 })
  await ui.click('Claude Code details')
}

// The branch that Create PR offers to propose. The project gets a remote on a
// forge that BuildDog drives no command-line tool for, so nothing is asked of
// it over the network, and only pressing Create would push.
const PULL_REQUEST_BRANCH = 'token-offsets'

async function startPullRequestBranch(ui) {
  const { project } = await ui.paths()
  git(project, 0, 'remote', 'add', 'origin', 'https://bitbucket.org/acme/parser-kit.git')
  git(project, 0, 'update-ref', 'refs/remotes/origin/main', 'main')
  git(project, 0, 'checkout', '-q', '-b', PULL_REQUEST_BRANCH)
  git(project, 0, 'commit', '-qam', 'Keep the start offset of each token')
}

/** Back on main, with the branch's commit uncommitted again. */
async function dropPullRequestBranch(ui) {
  const { project } = await ui.paths()
  git(project, 0, 'reset', '-q', '--mixed', 'main')
  git(project, 0, 'checkout', '-q', 'main')
  git(project, 0, 'branch', '-D', PULL_REQUEST_BRANCH)
  git(project, 0, 'remote', 'remove', 'origin')
}

const SKILL = `---
name: span-review
description: Check that no change drops a source span.
---

# Span review

Read each change to the lexer and the parser, and check that:

1. Every token still says where it starts.
2. No step throws a token away without saying so.
`

async function addProjectSkill(ui) {
  const folder = join((await ui.paths()).project, '.claude', 'skills', 'span-review')
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, 'SKILL.md'), SKILL)
}

async function removeProjectSkill(ui) {
  rmSync(join((await ui.paths()).project, '.claude'), { recursive: true, force: true })
}

// A plugin source that a person has added, with one plugin in it, as the app
// writes down what it read there. The stand-in agent offers the plugin by
// these ids. What the source list held before is put back afterwards, so the
// Extensions screens list only what the app came with.
const PLUGIN_SOURCE = {
  id: 'local:acme-plugins',
  kind: 'local',
  name: 'acme-plugins',
  repo: '',
  path: '/Users/dev/acme-plugins',
  monogram: 'AP',
  blurb: '',
  commitSha: '',
  scannedAt: '2026-01-01T00:00:00.000Z',
}
const pluginSkill = (name, description) => ({
  id: `span-tools/skills/${name}`,
  name,
  description,
  group: '',
  files: [{ path: 'SKILL.md', size: 0, blobSha: '', isEntry: true }],
  allowedTools: [],
  hasExecutables: false,
})
const PLUGIN_SCAN = {
  commitSha: '',
  skills: [],
  groups: [],
  plugins: [
    {
      id: 'span-tools',
      name: 'span-tools',
      description: 'Checks and draws the source spans of a parser.',
      version: '1.0.0',
      category: '',
      author: 'Acme',
      homepage: '',
      strict: true,
      tags: [],
      keywords: [],
      origin: { kind: 'in-tree', path: 'span-tools' },
      componentsKnown: true,
      readState: { status: 'read' },
      components: {
        skills: [
          pluginSkill('span-review', 'Check that no change drops a source span.'),
          pluginSkill('span-diagram', 'Draw the spans of a file as a diagram.'),
        ],
        commands: [],
        agents: [],
        hooks: [],
        mcpServers: [],
        lspServers: [],
        missingSkills: [],
      },
    },
  ],
}

async function changePluginSources(ui, change) {
  const file = join((await ui.paths()).profile, 'skill-sources.json')
  let store = { sources: [], scans: {} }
  try {
    store = JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    // Not written yet: the app has read no source.
  }
  change(store)
  writeFileSync(file, JSON.stringify(store))
}

const addPluginSource = (ui) =>
  changePluginSources(ui, (store) => {
    store.sources.push(PLUGIN_SOURCE)
    store.scans[PLUGIN_SOURCE.id] = PLUGIN_SCAN
  })

const removePluginSource = (ui) =>
  changePluginSources(ui, (store) => {
    store.sources = store.sources.filter((source) => source.id !== PLUGIN_SOURCE.id)
    delete store.scans[PLUGIN_SOURCE.id]
  })

export default [
  { name: 'chat-reply', group: 'Chat', run: (ui) => ui.openChat('reply') },
  { name: 'chat-tool-call', group: 'Chat', run: (ui) => ui.openChat('tool') },
  { name: 'chat-edit-group', group: 'Chat', run: (ui) => ui.openChat('edit') },
  { name: 'chat-failed-turn', group: 'Chat', run: (ui) => ui.openChat('fail') },
  { name: 'chat-permission-denied', group: 'Chat', run: (ui) => ui.openChat('permission') },
  {
    name: 'chat-options-menu',
    group: 'Chat',
    covers: ['menu:ComposerPlusMenu'],
    run: async (ui) => {
      await ui.openChat('reply')
      await ui.click('Options')
    },
  },
  {
    name: 'chat-slash-commands',
    group: 'Chat',
    run: async (ui) => {
      await ui.openChat('reply')
      await ui.typeInComposer('/')
    },
    after: async (ui) => {
      await ui.dismiss()
      await ui.clearComposer()
    },
  },
  {
    name: 'chat-mention-file',
    group: 'Chat',
    covers: ['menu:composerContextPicker'],
    run: async (ui) => {
      await ui.openChat('reply')
      await ui.typeInComposer('@')
    },
    after: async (ui) => {
      await ui.dismiss()
      await ui.clearComposer()
    },
  },
  {
    name: 'chat-find',
    group: 'Chat',
    run: async (ui) => {
      await ui.openChat('reply')
      await ui.command('chat.find')
      await ui.page.keyboard.type('token')
      await ui.wait(400)
    },
  },
  {
    name: 'chat-model-picker',
    group: 'Chat',
    run: async (ui) => {
      await ui.openChat('reply')
      await ui.command('chat.modelPicker.toggle')
    },
  },
  {
    name: 'chat-usage-limits',
    group: 'Chat',
    covers: ['menu:usageLimits', 'component:usageLimits'],
    run: async (ui) => {
      await ui.openChat('reply')
      await ui.command('usage.limits.show')
    },
  },
  ownChat({
    name: 'chat-working',
    message: '!working',
    until: 'how the parser reads its tokens',
    // The step's timer counts up, so the picture is taken at the same second.
    show: async (ui) => {
      await ui.waitFor(ui.button('Stop responding'))
      await ui.waitFor(ui.page.getByText('5s', { exact: true }))
    },
  }),
  ownChat({
    name: 'chat-permission-waiting',
    message: '!permission to say hello',
    show: async (ui) => {
      await ui.waitFor(ui.button('Allow once'))
    },
  }),
  ownChat({
    name: 'chat-question',
    message: '!question',
    show: async (ui) => {
      await ui.waitFor(ui.page.getByText('Tree nodes only'))
    },
  }),
  ownChat({
    name: 'chat-question-answered',
    message: '!question and answer',
    show: async (ui) => {
      await ui.clickText('Tree nodes only')
      await ui.click('Answer')
      await ui.waitFor(ui.page.getByText('You picked nodes.'))
      await ui.moveMouseAway()
    },
  }),
  ownChat({
    name: 'chat-rich-reply',
    message: '!rich',
    until: 'Hand them to the parser.',
    show: (ui) => ui.waitFor(ui.button('Open diagram')),
  }),
  ownChat({
    name: 'chat-diagram',
    covers: ['component:diagramViewer'],
    message: '!rich diagram',
    until: 'Hand them to the parser.',
    show: async (ui) => {
      // The chat shows behind the diagram, so it is brought to one place first.
      const open = ui.button('Open diagram')
      await open.evaluate((button) => button.scrollIntoView({ block: 'center' }))
      await ui.wait(600)
      await open.evaluate((button) => button.scrollIntoView({ block: 'center' }))
      await ui.click('Open diagram')
      await ui.waitFor(ui.page.getByRole('dialog', { name: 'Diagram' }))
      await ui.moveMouseAway()
    },
  }),
  ownChat({
    name: 'chat-artifact',
    message: '!artifact',
    until: 'It is ready to look at',
    show: (ui) => ui.waitFor(ui.button('Open Checkout, version 2')),
  }),
  ownChat({
    name: 'chat-artifact-open',
    covers: ['component:ArtifactDialog'],
    message: '!artifact again',
    until: 'It is ready to look at',
    show: async (ui) => {
      await ui.click('Open Checkout, version 2')
      await ui.waitFor(ui.button('Close'))
      // The page is drawn in a frame of its own, once its content is read.
      await ui.waitFor(ui.page.locator('[data-artifact-open] iframe'))
      await ui.moveMouseAway()
    },
    leave: (ui) => ui.page.keyboard.press('Escape'),
  }),
  ownChat({
    name: 'chat-artifact-comment-menu',
    covers: ['menu:visualComments'],
    message: '!artifact to comment on',
    until: 'It is ready to look at',
    show: async (ui) => {
      await ui.click('Open Checkout, version 2')
      const page = ui.page.locator('[data-artifact-open] iframe')
      await ui.waitFor(page)
      await ui.wait(600)
      await page.click({ button: 'right', position: { x: 60, y: 40 } })
      await ui.waitFor(ui.page.getByRole('menuitem', { name: 'Leave a comment' }))
    },
    // An artifact left open would cover every screen after this one.
    leave: async (ui) => {
      await ui.press('Escape')
      await ui.click('Close')
      await ui.page.locator('[data-artifact-open]').waitFor({ state: 'detached' })
    },
  }),
  ownChat({
    name: 'chat-artifact-versions',
    covers: ['menu:ArtifactDialog'],
    message: '!artifact with versions',
    until: 'It is ready to look at',
    show: async (ui) => {
      await ui.click('Open Checkout, version 2')
      await ui.click('Version 2, pick another')
      await ui.waitFor(ui.page.getByRole('menuitem').first())
    },
    leave: async (ui) => {
      await ui.page.keyboard.press('Escape')
      await ui.page.keyboard.press('Escape')
    },
  }),
  ownChat({
    name: 'chat-link-preview',
    message: '!links',
    until: 'shows the page',
    show: async (ui) => {
      const link = ui.button('Check the tax').filter({ visible: true }).last()
      await ui.waitFor(link)
      await link.hover()
      await ui.waitFor(ui.page.getByRole('tooltip').getByText('1 of 3 tasks'))
    },
    leave: (ui) => ui.moveMouseAway(),
  }),
  ownChat({
    name: 'chat-plugin-offer',
    message: '!plugin',
    until: 'This plugin can help with that.',
    before: addPluginSource,
    show: (ui) => ui.waitFor(ui.button('Install span-tools')),
    after: removePluginSource,
  }),
  ownChat({
    name: 'chat-plugin-install',
    covers: ['component:PluginInstallDialog'],
    message: '!plugin install',
    until: 'This plugin can help with that.',
    before: addPluginSource,
    show: async (ui) => {
      await ui.click('Install span-tools')
      await showsText('span-diagram')(ui)
    },
    // Escape does not close this dialog, so Cancel does.
    leave: (ui) => ui.click('Cancel'),
    after: removePluginSource,
  }),
  {
    name: 'chat-skills',
    group: 'Chat',
    run: async (ui) => {
      await addProjectSkill(ui)
      await ui.openChat('reply')
      await ui.click('Skills')
      await showsText('span-review')(ui)
    },
    after: removeProjectSkill,
  },
  {
    name: 'chat-skill-reader',
    group: 'Chat',
    covers: ['component:composerSkillReader'],
    run: async (ui) => {
      await addProjectSkill(ui)
      await ui.openChat('reply')
      await ui.click('Skills')
      await ui.clickText('span-review')
      // The chip opens its card when the pointer reaches it.
      await ui.button('span-review').hover()
      await ui.click('Open skill')
      await ui.waitFor(ui.page.getByRole('dialog', { name: 'span-review' }))
    },
    after: async (ui) => {
      await ui.dismiss()
      await ui.click('Remove span-review')
      await removeProjectSkill(ui)
    },
  },
  ownChat({
    name: 'chat-side-question',
    covers: ['component:sideQuestion'],
    message: 'How does the lexer keep offsets?',
    until: 'you said "How does',
    engine: 'Claude Code',
    before: (ui) => useClaudeCommand(ui, STAND_IN_CLAUDE, STAND_IN_CLAUDE),
    show: async (ui) => {
      await ui.command('chat.sideQuestion')
      await ui.page.getByRole('textbox', { name: 'Side question' }).fill('Why keep them?')
      await ui.click('Ask')
      await showsText(/so an error can point at the right place/)(ui)
    },
    after: (ui) => useClaudeCommand(ui, 'claude', 'Couldn’t find claude'),
  }),
  ownChat({
    name: 'chat-create-pull-request',
    covers: ['component:createPullRequest'],
    message: 'Open a pull request for the token offsets',
    until: 'you said "Open a pull request',
    before: startPullRequestBranch,
    show: async (ui) => {
      await ui.click('Show agent details')
      await ui.click('Create a pull request from this branch')
      await ui.page.getByRole('textbox', { name: 'Title' }).fill('Keep the start offset of each token')
      await ui.page.getByRole('textbox', { name: 'Description' }).fill('An error can now point at the right place.')
    },
    after: async (ui) => {
      await dropPullRequestBranch(ui)
      const hide = ui.button('Hide agent details')
      if (await hide.count()) await hide.click()
    },
  }),
]
