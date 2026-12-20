import assert from 'node:assert/strict'
import { getCommandDefinition } from './commandRegistry'
import { isCommandAvailable, isCommandEnabled, isCommandIdEnabled, isCommandInScope } from './availability'
import type { CommandScope } from './types'
import { test } from 'vitest'

test('availability', async () => {
  function def(id: string) {
    const command = getCommandDefinition(id)
    assert.ok(command, `expected registry command ${id}`)
    return command
  }

  // Commands with no preconditions are always available regardless of context.
  assert.equal(isCommandAvailable({ availability: undefined }, {}), true)
  assert.equal(isCommandAvailable({ availability: [] }, {}), true)
  assert.equal(isCommandAvailable({ availability: ['always'] }, {}), true)

  // ANDed preconditions: every declared condition must hold.
  const twoConditions = { availability: ['activeWorkspace', 'gitPanelActive'] as const }
  assert.equal(isCommandAvailable(twoConditions, { activeWorkspace: true }), false)
  assert.equal(isCommandAvailable(twoConditions, { gitPanelActive: true }), false)
  assert.equal(isCommandAvailable(twoConditions, { activeWorkspace: true, gitPanelActive: true }), true)

  // Scope membership gate (open panel:* family — module-derived scopes match
  // by string identity like the named ones).
  assert.equal(isCommandInScope({ scopes: ['panel:notebook'] }, ['panel:notebook']), true)
  assert.equal(isCommandInScope({ scopes: ['panel:notebook'] }, ['panel:calendar']), false)
  assert.equal(isCommandInScope({ scopes: ['panel:calendar'] }, ['panel:calendar']), true)

  // A capability module's commands ride module command contributions, not the
  // shell registry. Those contribution shapes are exercised here
  // directly: an availability predicate evaluates against the published
  // ModuleCommandContext view (fail-closed with no context), and scope-only
  // commands stay scope-gated.
  const refreshBoard = {
    scopes: ['panel:notebook'] as const,
    availabilityPredicate: (context: { activeWorkspaceMode: string | null }) =>
      context.activeWorkspaceMode === 'notebook',
  }
  const moduleScopes: CommandScope[] = [
    'global',
    'workspace',
    'workspace-navigation',
    'panel:notebook',
    'panel:calendar',
  ]
  assert.equal(
    isCommandEnabled(refreshBoard, moduleScopes, {}, { activeWorkspaceId: 'ws-1', activeWorkspaceMode: 'notebook' }),
    true,
  )
  assert.equal(
    isCommandEnabled(refreshBoard, moduleScopes, {}, { activeWorkspaceId: 'ws-1', activeWorkspaceMode: 'standard' }),
    false,
  )
  assert.equal(isCommandEnabled(refreshBoard, moduleScopes, {}), false, 'no context wired fails closed')
  // A throwing predicate fails closed instead of unwinding the caller.
  assert.equal(
    isCommandAvailable(
      {
        availabilityPredicate: () => {
          throw new Error('module bug')
        },
      },
      {},
      { activeWorkspaceId: 'ws-1', activeWorkspaceMode: 'notebook' },
    ),
    false,
  )
  // Scope-only module commands stay scope-gated.
  assert.equal(isCommandEnabled({ scopes: ['panel:calendar'] as const }, moduleScopes, {}), true)
  assert.equal(isCommandEnabled({ scopes: ['panel:calendar'] as const }, ['global', 'workspace'], {}), false)

  // Git / terminal: workspace-scoped, gated on an active workspace.
  const workspaceScopes: CommandScope[] = ['global', 'workspace', 'workspace-navigation']
  assert.equal(isCommandIdEnabled('panel.git.toggle', workspaceScopes, { activeWorkspace: true }), true)
  assert.equal(isCommandIdEnabled('panel.git.toggle', workspaceScopes, {}), false)
  assert.equal(isCommandIdEnabled('terminal.new', workspaceScopes, { activeWorkspace: true, chatTerminal: true }), true)
  assert.equal(isCommandIdEnabled('terminal.new', ['global'], { activeWorkspace: true, chatTerminal: true }), false)

  // Git refresh/fetch/commit run real Git-panel handlers — only available while
  // the Git panel is mounted (gitPanelActive), in addition to an active workspace.
  for (const id of ['git.refresh', 'git.fetch', 'git.commit']) {
    assert.equal(isCommandIdEnabled(id, workspaceScopes, { activeWorkspace: true }), false)
    assert.equal(isCommandIdEnabled(id, workspaceScopes, { activeWorkspace: true, gitPanelActive: true }), true)
    assert.equal(isCommandIdEnabled(id, ['global'], { activeWorkspace: true, gitPanelActive: true }), false)
  }

  // Stop needs a live terminal session (terminalActive), the exact
  // precondition its handler requires, so it is never offered where runCommand
  // would return false. Focus does not: it opens a terminal when there is none,
  // so it needs what opening one needs, as terminal.new does.
  assert.equal(isCommandIdEnabled('terminal.stop', workspaceScopes, { activeWorkspace: true }), false)
  assert.equal(
    isCommandIdEnabled('terminal.stop', workspaceScopes, { activeWorkspace: true, terminalActive: true }),
    true,
  )
  // Scope still gates it: a live terminal alone does not enable the command.
  assert.equal(isCommandIdEnabled('terminal.stop', ['global'], { activeWorkspace: true, terminalActive: true }), false)
  assert.equal(isCommandIdEnabled('terminal.focus', workspaceScopes, { activeWorkspace: true }), false)
  assert.equal(
    isCommandIdEnabled('terminal.focus', workspaceScopes, { activeWorkspace: true, activeRecord: true }),
    true,
  )

  // Unknown ids never enable.
  assert.equal(isCommandIdEnabled('does.not.exist', workspaceScopes, { activeWorkspace: true }), false)

  // isCommandEnabled mirrors isCommandIdEnabled for a resolved definition.
  assert.equal(
    isCommandEnabled(def('terminal.new'), workspaceScopes, { activeWorkspace: true, chatTerminal: true }),
    true,
  )

  console.log('availability.test.ts passed')
})
