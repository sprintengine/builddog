import assert from 'node:assert/strict'

import { createModuleTabFocuser, type HeldChat } from './workspace-tabs'
import { createRendererHost } from './renderer-host'
import { workspaceWorkingRoot } from '../utils/workspaceWorktree'
import { test } from 'vitest'

test('live-runtime', () => {
  // Tab focus, tested through its injected ports (chats by agent id, files by
  // relative path), plus the host's gate on the agent-runtime module: named
  // causes for "not wired" and "the Agent Runtime module is disabled".

  function testTabFocus(): void {
    // Which chats a window holds, and what moves, is workspace-tabs.test.ts's;
    // this is the input's own contract over the ports.
    const reveals: Array<{ layerId: string; agentId: string; name: string }> = []
    const held = (layerId: string, workingRoot: string | null): HeldChat => ({
      layerId,
      viewKey: `env-own:${layerId}`,
      workingRoot,
      agents: [{ id: 'agent-poet', name: 'Poet' }],
    })
    const focus = createModuleTabFocuser({
      heldChat: (workspaceId) =>
        workspaceId === 'ws-1'
          ? held('ws-1', '/repo')
          : workspaceId === 'ws-folderless'
            ? held(workspaceId, null)
            : null,
      revealAgentTab: (chat, agentId, name) => reveals.push({ layerId: chat.layerId, agentId, name }) > 0,
      focusFileTab: (chat, absolutePath) => chat.layerId === 'ws-1' && absolutePath === '/repo/notes/plan.md',
    })

    // Files: workspace-relative paths only; escapes refuse.
    assert.equal(focus({ workspaceId: 'ws-1', kind: 'file', id: 'notes/plan.md' }), true)
    assert.equal(focus({ workspaceId: 'ws-1', kind: 'file', id: '/etc/passwd' }), false)
    assert.equal(focus({ workspaceId: 'ws-1', kind: 'file', id: 'C:\\Windows\\win.ini' }), false)
    assert.equal(focus({ workspaceId: 'ws-1', kind: 'file', id: '../escape.md' }), false)
    assert.equal(focus({ workspaceId: 'ws-folderless', kind: 'file', id: 'notes/plan.md' }), false)
    assert.equal(focus({ workspaceId: 'ws-x', kind: 'file', id: 'notes/plan.md' }), false)

    // Chats: an EXISTING chat, revealed under its real display name. An
    // unknown id mints no phantom tab, and a chat this window does not hold
    // is not reached.
    assert.equal(focus({ workspaceId: 'ws-1', kind: 'chat', id: 'agent-poet' }), true)
    assert.deepEqual(reveals, [{ layerId: 'ws-1', agentId: 'agent-poet', name: 'Poet' }])
    assert.equal(focus({ workspaceId: 'ws-1', kind: 'chat', id: 'agent-ghost' }), false)
    assert.equal(focus({ workspaceId: 'ws-x', kind: 'chat', id: 'agent-poet' }), false)
    assert.equal(reveals.length, 1)
  }

  function testAgentRuntimeGate(): void {
    const kernel = createRendererHost()
    const host = kernel.hostFor('test-module')
    const chat = { workspaceId: 'ws-1', kind: 'chat', id: 'a-1' } as const

    // Unwired (early boot, tests): a named "not wired" cause.
    assert.throws(() => host.focusTab(chat), /has not wired/)

    const focused: string[] = []
    kernel.setTabFocuser((input) => {
      focused.push(`${input.kind}:${input.id}`)
      return true
    })

    // Disabled Agent Runtime module: a cause of its own, so a module author
    // can tell this apart from an unwired shell.
    let agentRuntimeEnabled = false
    kernel.setModuleEnablementResolver(() => agentRuntimeEnabled)
    assert.throws(() => host.focusTab(chat), /Agent Runtime module is disabled/)

    agentRuntimeEnabled = true
    assert.equal(host.focusTab({ workspaceId: 'ws-1', kind: 'file', id: 'notes/plan.md' }), true)
    assert.deepEqual(focused, ['file:notes/plan.md'])
  }

  function testEffectiveWorkingRoot(): void {
    // Worktree-backed workspace: live work happens under the worktree.
    const worktreePath = '/Users/example/.builddog-worktrees/project/auth'
    assert.equal(workspaceWorkingRoot({ folderPath: worktreePath, worktree: { branch: 'agent/auth' } }), worktreePath)
    // Plain workspace: the primary checkout IS the working root.
    assert.equal(
      workspaceWorkingRoot({ folderPath: '/Users/example/project', worktree: null }),
      '/Users/example/project',
    )
    // Folderless: null, never a fallback.
    assert.equal(workspaceWorkingRoot({ folderPath: null, worktree: null }), null)
  }

  testTabFocus()
  testAgentRuntimeGate()
  testEffectiveWorkingRoot()
})
