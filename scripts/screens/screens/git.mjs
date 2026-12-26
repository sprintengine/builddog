// What opens from the Git pane. The pane itself is pictured in pane.mjs.
// What a screen is made of is said in ../screens.mjs.

import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { git } from '../profile.mjs'
import { closeTool, openPane, worldOf } from '../ui.mjs'

async function openChanges(ui) {
  await ui.openChat('reply')
  await openPane(ui, 'Git')
  await ui.page.getByRole('tab', { name: 'Changes' }).first().click()
}

async function openTab(ui, tab) {
  await ui.openChat('reply')
  await openPane(ui, 'Git')
  await ui.page.getByRole('tab', { name: tab }).first().click()
  await ui.wait(800)
}

/** A screen of one of the Git pane's tabs, with something open over it. */
const onTab = ({ tab, show, leave, ...screen }) => ({
  group: 'Git',
  ...screen,
  run: async (ui) => {
    await openTab(ui, tab)
    await show(ui)
  },
  after: async (ui) => {
    await ui.dismiss()
    await leave?.(ui)
    await closeTool(ui)
  },
})

const menuItem = (ui, name) => ui.page.getByRole('menuitem', { name })
const dialog = (ui, name) => ui.page.getByRole('dialog', { name })

const changedFile = (ui) => ui.page.getByRole('region', { name: /pane$/ }).getByText('lexer.ts').first()

// A remote that is a folder here, and a hook that holds a push for as long as
// its file is there, so that a push under way can be pictured.
async function remoteOf(ui) {
  const { projects } = await worldOf(ui)
  return {
    project: ui.world.project,
    remote: join(projects, 'parser-kit.git'),
    hook: join(ui.world.project, '.git', 'hooks', 'pre-push'),
  }
}

// Two branches that change one line of a file, stopped half way through their merge.
function startConflict(project) {
  const change = (line) => {
    writeFileSync(parser, whole.replace('return lex(source)', line))
    git(project, 1, 'commit', '-qm', line, '--', 'src/parser.ts')
  }
  const parser = join(project, 'src', 'parser.ts')
  const whole = readFileSync(parser, 'utf8')
  git(project, 1, 'tag', 'before-conflict')
  git(project, 1, 'checkout', '-q', '-b', 'trim')
  change('return lex(source.trim())')
  git(project, 1, 'checkout', '-q', 'main')
  change('return lex(source).filter(Boolean)')
  try {
    git(project, 1, 'merge', '-q', 'trim')
  } catch {
    // git ends with an error when a merge stops on a conflict.
  }
}

function endConflict(project) {
  git(project, 1, 'merge', '--abort')
  git(project, 1, 'reset', '-q', '--keep', 'before-conflict')
  git(project, 1, 'tag', '-d', 'before-conflict')
  git(project, 1, 'branch', '-qD', 'trim')
}

const conflicted = (ui) => ui.button('Open src/parser.ts, conflicted')

export default [
  {
    name: 'git-push-running',
    group: 'Git',
    run: async (ui) => {
      const { project, remote, hook } = await remoteOf(ui)
      mkdirSync(remote, { recursive: true })
      git(remote, 1, 'init', '-q', '--bare')
      git(project, 1, 'remote', 'add', 'origin', remote)
      writeFileSync(hook, '#!/bin/sh\nsleep 60\n')
      chmodSync(hook, 0o755)
      await openChanges(ui)
      await ui.click('Publish branch')
      await ui.waitFor(ui.button('Stop'))
      await ui.moveMouseAway()
    },
    after: async (ui) => {
      const { project, remote, hook } = await remoteOf(ui)
      await ui.click('Stop')
      await ui.button('Stop').waitFor({ state: 'hidden' })
      git(project, 1, 'remote', 'remove', 'origin')
      rmSync(hook, { force: true })
      rmSync(remote, { recursive: true, force: true })
      await closeTool(ui)
    },
  },
  {
    name: 'git-conflict',
    group: 'Git',
    run: async (ui) => {
      startConflict(ui.world.project)
      await openChanges(ui)
      await ui.waitFor(conflicted(ui))
    },
    after: async (ui) => {
      endConflict(ui.world.project)
      await closeTool(ui)
    },
  },
  {
    name: 'git-conflict-resolver',
    group: 'Git',
    run: async (ui) => {
      startConflict(ui.world.project)
      await openChanges(ui)
      await ui.click('Resolve src/parser.ts')
      await ui.waitFor(ui.button('Save as resolved'))
      await ui.wait(1500)
    },
    after: async (ui) => {
      endConflict(ui.world.project)
      await closeTool(ui)
      await closeTool(ui)
    },
  },
  {
    name: 'git-change-menu',
    group: 'Git',
    run: async (ui) => {
      await openChanges(ui)
      await changedFile(ui).click({ button: 'right' })
      await ui.waitFor(ui.page.getByRole('menuitem', { name: 'Changelist', exact: true }))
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
      await ui.page.getByRole('menuitem', { name: 'Changelist', exact: true }).hover()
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
  onTab({
    name: 'git-changelist-menu',
    tab: 'Changes',
    covers: ['menu:GitChangesList'],
    show: async (ui) => {
      await ui.click('Actions for Changes')
      await ui.waitFor(menuItem(ui, 'Untick all in “Changes”'))
    },
  }),
  onTab({
    name: 'git-discard',
    tab: 'Changes',
    show: async (ui) => {
      await ui.click('Actions for Changes')
      await menuItem(ui, 'Discard all in “Changes”…').click()
      await ui.waitFor(dialog(ui, /^Discard/))
    },
  }),
  onTab({
    name: 'git-commit-message',
    tab: 'Changes',
    show: async (ui) => {
      await ui.page.getByRole('checkbox', { name: 'Tick every file in Changes' }).click()
      await ui.page.getByRole('textbox', { name: 'Commit message' }).fill('Keep the start offset of each token')
      await ui.waitFor(ui.page.getByRole('button', { name: 'Commit', exact: true, disabled: false }))
    },
    leave: async (ui) => {
      await ui.page.getByRole('textbox', { name: 'Commit message' }).fill('')
      await ui.page.getByRole('checkbox', { name: 'Tick every file in Changes' }).click()
      await ui.waitFor(ui.page.getByText('Tick files to commit'))
    },
  }),
  onTab({
    name: 'git-group-menu',
    tab: 'Changes',
    covers: ['menu:GitChangesToolbar'],
    show: async (ui) => {
      await ui.click('Group by changelist')
      await ui.waitFor(ui.page.getByRole('menuitemradio', { name: 'Directory' }))
    },
  }),
  onTab({
    name: 'git-branches',
    tab: 'Changes',
    covers: ['menu:BranchPicker'],
    show: async (ui) => {
      await ui.button(/^Current branch: /).click()
      await ui.waitFor(ui.page.getByRole('option', { name: 'spans' }))
    },
  }),
  onTab({
    name: 'git-stash',
    tab: 'Changes',
    show: async (ui) => {
      await ui.click('Stash all changes')
      await ui.waitFor(dialog(ui, 'Stash changes'))
    },
  }),
  onTab({
    name: 'git-commit-menu',
    tab: 'Log',
    covers: ['menu:GitGraphView'],
    show: async (ui) => {
      await ui.button(/^Commit \w+ actions$/).click()
      await ui.waitFor(menuItem(ui, 'New branch from here…'))
    },
  }),
  onTab({
    name: 'git-worktree-menu',
    tab: 'Worktrees',
    covers: ['menu:WorktreeManager'],
    show: async (ui) => {
      await ui.click('Actions for worktree main')
      await ui.waitFor(menuItem(ui, 'Open terminal here'))
    },
  }),
  onTab({
    name: 'git-new-worktree',
    tab: 'Worktrees',
    show: async (ui) => {
      await ui.click('New worktree')
      await ui.waitFor(ui.button('Create worktree'))
    },
    leave: (ui) => ui.click('Cancel'),
  }),
  onTab({
    name: 'git-drop-stash',
    tab: 'Stashes',
    covers: ['menu:GitPanel'],
    show: async (ui) => {
      await ui.click('More for “README note”')
      await menuItem(ui, 'Delete…').click()
      await ui.waitFor(dialog(ui, 'Delete these stashed changes?'))
    },
  }),
  onTab({
    name: 'git-terminal',
    tab: 'Terminal',
    covers: ['tab:git/terminal'],
    show: (ui) => ui.waitFor(ui.page.getByRole('textbox', { name: 'Terminal input' })),
  }),
]
