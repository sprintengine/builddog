import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { removeTestFolder, testDatabaseAt } from '../../tests/studio-database'

import { createWorkspaceSyncService } from './workspace-sync-service'
import { createWorkspaceRegistryService } from './workspace-registry-service'
import { createInMemoryWorkspaceRegistryStore, createWorkspaceRegistryStore } from './workspace-registry-store'
import { emptyWorkspaceRegistryFile, toWorkspaceRegistryRecord } from '../shared/workspace-registry'
import type { Workspace } from '../shared/workspace'
import { applyAgentPatch, type WorkspaceSyncCommand, type WorkspaceSyncSnapshot } from '../shared/workspace-sync'
import { defaultAgent } from '../shared/agent-state'
import { test } from 'vitest'
import { ownChatKey as k, TEST_OWN_ENVIRONMENT_ID, testChatViewAddressing } from '../shared/chat-views.test-helper'
import type { ChatView } from '../shared/chat-views'

/** This Studio's own chat `id`, as a window arranges it. */
function ownView(id: string): ChatView {
  return {
    key: k(id),
    chatId: id,
    route: null,
    environmentId: TEST_OWN_ENVIRONMENT_ID,
    layoutModel: { global: {}, borders: [], layout: { type: 'row', children: [] } },
    layoutEditedAt: 1,
  }
}

test('workspace-sync-service', async () => {
  function workspace(id: string, folderPath: string | null = null): Workspace {
    return {
      id,
      name: id,
      mode: 'standard',
      folderPath,
      templateId: 'standard-test',
      agents: {},
      worktreeState: { containerPath: null, entries: {}, updatedAt: null },
      createdAt: 1,
    }
  }

  function snapshot(): WorkspaceSyncSnapshot {
    return {
      // The bus sequence restarts at 0 each boot (the replay log is in-memory), so
      // a seeded registry starts the run at 0 and a reconnecting window takes a
      // full snapshot rather than replaying across the restart boundary.
      sequence: 0,
      state: {
        workspaces: [workspace('ws-one'), workspace('ws-two')],
        chatViews: [ownView('ws-one'), ownView('ws-two')],
        activeChat: k('ws-one'),
        primaryWorkspaceWindowId: 'primary',
        workspaceWindows: [
          {
            id: 'primary',
            kind: 'primary',
            chats: [k('ws-one')],
            activeChat: k('ws-one'),
            bounds: null,
            isMaximized: false,
            displayId: null,
            createdAt: 1,
            lastFocusedAt: 1,
          },
          {
            id: 'detached-a',
            kind: 'detached',
            chats: [k('ws-two')],
            activeChat: k('ws-two'),
            bounds: null,
            isMaximized: false,
            displayId: null,
            createdAt: 1,
            lastFocusedAt: 1,
          },
        ],
      },
    }
  }

  async function main(): Promise<void> {
    // The bus reads and writes through the registry now, so a seeded test
    // service is a seeded registry. `initialSnapshot` is gone with the
    // non-authoritative mirror it used to seed.
    const seeded = snapshot()
    const registry = createWorkspaceRegistryService({
      addressing: testChatViewAddressing(),
      store: createInMemoryWorkspaceRegistryStore({
        ...emptyWorkspaceRegistryFile(1),
        revision: 1,
        workspaces: seeded.state.workspaces.map((entry) => toWorkspaceRegistryRecord(entry, 1)),
        workspaceWindows: seeded.state.workspaceWindows,
        primaryWorkspaceWindowId: seeded.state.primaryWorkspaceWindowId,
        chatViews: seeded.state.chatViews,
        activeChat: seeded.state.activeChat,
      }),
      now: () => 1234,
    })
    const service = createWorkspaceSyncService({ registry, maxReplayEvents: 2, now: () => 1234 })

    function assertRejectedWithoutMutation(
      command: unknown,
      reason: string,
      sourceWindowId = 'primary',
      expectedSequence = 0,
    ): void {
      const before = service.getSnapshot()
      const result = service.dispatch({ sourceWindowId, command })
      assert.equal(result.ok, false)
      assert.equal(result.reason, reason)
      assert.deepEqual(service.getSnapshot(), before, `${reason} should not mutate the service snapshot`)
      assert.equal(
        service.getSnapshot().sequence,
        expectedSequence,
        `${reason} should not advance the service sequence`,
      )
      assert.deepEqual(service.getEventsAfter(expectedSequence), [], `${reason} should not append replay events`)
    }

    assertRejectedWithoutMutation(
      {
        type: 'workspace_window.set_active',
        payload: { windowId: 'detached-a', chat: k('ws-two') },
      },
      'window_authority_mismatch',
    )
    assertRejectedWithoutMutation(
      {
        type: 'workspace.move_to_window',
        payload: {
          chat: k('ws-two'),
          fromWindowId: 'detached-a',
          toWindowId: 'primary',
          makeActive: true,
        },
      },
      'window_authority_mismatch',
    )
    assertRejectedWithoutMutation(
      {
        type: 'workspace_window.update_placement',
        payload: {
          windowId: 'detached-a',
          bounds: { x: 1, y: 2, width: 900, height: 700 },
          isMaximized: true,
          displayId: 9,
        },
      },
      'window_authority_mismatch',
    )
    assertRejectedWithoutMutation(
      {
        type: 'workspace_window.update_placement',
        payload: {
          windowId: 'unknown-window',
          bounds: { x: 1, y: 2, width: 900, height: 700 },
          isMaximized: true,
          displayId: 9,
        },
      },
      'unknown_window',
      'unknown-window',
    )
    assertRejectedWithoutMutation(
      {
        type: 'workspace_window.close',
        payload: { windowId: 'detached-a', fallbackWindowId: 'primary' },
      },
      'window_authority_mismatch',
    )
    assertRejectedWithoutMutation(
      {
        type: 'workspace.created',
        payload: {
          workspace: workspace('cross-window-created'),
          windowId: 'detached-a',
          insert: { kind: 'folder_head', folderPath: null },
        },
      },
      'window_authority_mismatch',
    )
    assertRejectedWithoutMutation(
      {
        type: 'workspace.created',
        payload: {
          workspace: workspace('unknown-window-created'),
          windowId: 'unknown-window',
          insert: { kind: 'folder_head', folderPath: null },
        },
      },
      'unknown_window',
      'unknown-window',
    )

    const invalidMove = service.dispatch({
      sourceWindowId: 'primary',
      command: {
        type: 'workspace.move_to_window',
        payload: {
          chat: k('ws-two'),
          fromWindowId: 'primary',
          toWindowId: 'detached-a',
          makeActive: true,
        },
      },
    })
    assert.equal(invalidMove.ok, false)
    assert.equal(invalidMove.reason, 'chat_not_in_source_window')
    assert.equal(service.getSnapshot().sequence, 0, 'invalid commands do not advance the service sequence')
    assert.deepEqual(
      service.getSnapshot().state.workspaceWindows.map((windowState) => windowState.chats),
      [[k('ws-one')], [k('ws-two')]],
      'invalid commands do not mutate the service snapshot',
    )

    const activeCommand: WorkspaceSyncCommand = {
      type: 'workspace_window.set_active',
      payload: { windowId: 'primary', chat: k('ws-one') },
    }
    const active = service.dispatch({ sourceWindowId: 'primary', command: activeCommand })
    assert.equal(active.ok, true)
    assert.equal(active.event.sequence, 1)
    assert.equal(active.event.id, 'workspace-sync-1')
    assert.equal(active.event.createdAt, 1234)
    assert.equal(active.event.type, 'workspace_window.active_changed')

    const placement = service.dispatch({
      sourceWindowId: 'detached-a',
      command: {
        type: 'workspace_window.update_placement',
        payload: {
          windowId: 'detached-a',
          bounds: { x: 1, y: 2, width: 900, height: 700 },
          isMaximized: true,
          displayId: 9,
        },
      },
    })
    assert.equal(placement.ok, true)
    assert.equal(placement.event.sequence, 2)

    const session = service.dispatch({
      sourceWindowId: 'primary',
      command: {
        type: 'agent_terminal.assign_session',
        payload: { workspaceId: 'ws-one', agentId: 'agent-one', sessionId: 'session-one', cli: 'codex' },
      },
    })
    assert.equal(session.ok, true)
    assert.equal(session.event.sequence, 3)

    assert.deepEqual(
      service.getEventsAfter(0).map((event) => event.sequence),
      [2, 3],
      'replay is bounded to the retained event window',
    )
    assert.deepEqual(
      service.getEventsAfter(2).map((event) => event.sequence),
      [3],
      'replay returns deterministic events after the requested sequence',
    )

    const terminalFromWrongWindow = service.dispatch({
      sourceWindowId: 'detached-a',
      command: {
        type: 'agent_terminal.update_launch_state',
        payload: { workspaceId: 'ws-one', agentId: 'agent-one', cliSessionId: null, cliHasLaunched: false },
      },
    })
    assert.equal(terminalFromWrongWindow.ok, false)
    assert.equal(terminalFromWrongWindow.reason, 'workspace_not_in_source_window')
    assert.equal(service.getSnapshot().sequence, 3)

    const transfer = service.dispatch({
      sourceWindowId: 'primary',
      command: {
        type: 'workspace.move_to_window',
        payload: {
          chat: k('ws-one'),
          fromWindowId: 'primary',
          toWindowId: 'detached-a',
          makeActive: true,
        },
      },
    })
    assert.equal(transfer.ok, true, 'source window can transfer a workspace it owns to another window')
    assert.equal(transfer.event.sequence, 4)

    // AC2: the primary window cannot be closed, even by its own renderer.
    assertRejectedWithoutMutation(
      {
        type: 'workspace_window.close',
        payload: { windowId: 'primary', fallbackWindowId: 'detached-a' },
      },
      'cannot_close_primary_window',
      'primary',
      4,
    )

    // AC5: a successful detached-window close records the chats the
    // fallback window inherits in the event payload. After the transfer above,
    // detached-a owns ws-two (seeded) plus ws-one (moved in), in that order.
    const close = service.dispatch({
      sourceWindowId: 'detached-a',
      command: {
        type: 'workspace_window.close',
        payload: { windowId: 'detached-a', fallbackWindowId: 'primary' },
      },
    })
    assert.equal(close.ok, true, 'a detached window can close itself with a known fallback')
    assert.equal(close.event.sequence, 5)
    assert.equal(close.event.type, 'workspace_window.closed')
    assert.ok('movedChats' in close.event.payload, 'closed event payload records the moved chats')
    assert.deepEqual(
      (close.event.payload as { movedChats: string[] }).movedChats,
      [k('ws-two'), k('ws-one')],
      'closed event records every closing-window workspace routed to the fallback',
    )
    assert.equal(
      service.getSnapshot().state.workspaceWindows.find((windowState) => windowState.id === 'detached-a'),
      undefined,
      'the closed window is dropped from the service snapshot',
    )

    // The snapshot is cloned once per registry mutation, not once per read: two
    // reads of an unchanged registry are the same object, and a mutation hands
    // back a new one. This is what keeps a caller that looks up one workspace
    // per row of a long list from cloning the whole registry per row.
    const cachedA = service.getSnapshot()
    const cachedB = service.getSnapshot()
    assert.equal(cachedA, cachedB, 'an unchanged registry serves the same snapshot object')
    const renamed = service.dispatch({
      sourceWindowId: 'primary',
      command: { type: 'workspace.rename', payload: { workspaceId: 'ws-two', name: 'Renamed', editedAt: 1234 } },
    })
    assert.equal(renamed.ok, true, 'the rename is accepted')
    const cachedC = service.getSnapshot()
    assert.notEqual(cachedC, cachedA, 'a mutation invalidates the cached snapshot')
    assert.equal(cachedC.state.workspaces.find((entry) => entry.id === 'ws-two')?.name, 'Renamed')
    assert.equal(
      cachedA.state.workspaces.find((entry) => entry.id === 'ws-two')?.name,
      'ws-two',
      'the earlier snapshot is still the clone it was, untouched by the mutation',
    )
    assert.equal(service.getSnapshot(), cachedC, 'and the new snapshot is cached in turn')

    console.log('workspace-sync-service.test.ts: ok')
  }

  const suiteRun = main()

  await suiteRun
})

test('only Mark unread’s own command may move the visit clock back', () => {
  const record: Workspace = {
    id: 'ws-one',
    name: 'ws-one',
    mode: 'standard',
    folderPath: null,
    templateId: 'standard-test',
    agents: {},
    worktreeState: { containerPath: null, entries: {}, updatedAt: null },
    createdAt: 1,
    lastVisitedAt: 9_000,
  }
  let clock = 20_000
  const registry = createWorkspaceRegistryService({
    addressing: testChatViewAddressing(),
    store: createInMemoryWorkspaceRegistryStore({
      ...emptyWorkspaceRegistryFile(1),
      revision: 1,
      workspaces: [toWorkspaceRegistryRecord(record, 1)],
      workspaceWindows: [
        {
          id: 'primary',
          kind: 'primary',
          chats: [k('ws-one')],
          activeChat: k('ws-one'),
          bounds: null,
          isMaximized: false,
          displayId: null,
          createdAt: 1,
          lastFocusedAt: 1,
        },
      ],
      primaryWorkspaceWindowId: 'primary',
      chatViews: [ownView('ws-one')],
      activeChat: k('ws-one'),
    }),
    now: () => clock,
  })
  const service = createWorkspaceSyncService({ registry, now: () => clock })
  const visitClock = () => registry.getRecord('ws-one')?.lastVisitedAt

  // A window cannot send the stamp, however well formed.
  const fromWindow = service.dispatch({
    sourceWindowId: 'primary',
    command: {
      type: 'workspace.update_fields',
      payload: { workspaceId: 'ws-one', patch: { lastVisitedAt: 1_000, visitRewoundAt: 30_000 }, editedAt: 1 },
    },
  })
  assert.equal(fromWindow.ok, false)
  assert.equal(fromWindow.reason, 'field_not_editable')
  // Nor can main's general field write.
  const fromMain = service.updateWorkspaceFields('ws-one', { lastVisitedAt: 1_000, visitRewoundAt: 30_000 }, 'ui')
  assert.equal(fromMain.ok, false)
  assert.equal(visitClock(), 9_000)

  // A rewind goes to a time, never to nothing.
  assert.equal(service.rewindVisit('ws-one', Number.NaN, 'ui').ok, false)
  assert.equal(visitClock(), 9_000)

  const rewound = service.rewindVisit('ws-one', 4_999, 'mobile')
  assert.equal(rewound.ok, true)
  assert.equal(visitClock(), 4_999)
  assert.equal(registry.getRecord('ws-one')?.visitRewoundAt, 20_000)
  // A lagging visit from before it still cannot undo it, and a later one moves on.
  service.updateWorkspaceFields('ws-one', { lastVisitedAt: 1_000 }, 'ui')
  assert.equal(visitClock(), 4_999)
  clock += 1
  service.updateWorkspaceFields('ws-one', { lastVisitedAt: 21_000 }, 'ui')
  assert.equal(visitClock(), 21_000)
})

test("main's own title carries the lock and never outranks a person's rename", () => {
  const record: Workspace = {
    id: 'ws-chat',
    name: 'Chat 3',
    mode: 'standard',
    folderPath: '/Users/dev/app',
    templateId: 'solo-chat',
    agents: {},
    worktreeState: { containerPath: null, entries: {}, updatedAt: null },
    createdAt: 1,
  }
  let clock = 20_000
  const registry = createWorkspaceRegistryService({
    addressing: testChatViewAddressing(),
    store: createInMemoryWorkspaceRegistryStore({
      ...emptyWorkspaceRegistryFile(1),
      revision: 1,
      workspaces: [toWorkspaceRegistryRecord(record, 1)],
      workspaceWindows: [
        {
          id: 'primary',
          kind: 'primary',
          chats: [k('ws-chat')],
          activeChat: k('ws-chat'),
          bounds: null,
          isMaximized: false,
          displayId: null,
          createdAt: 1,
          lastFocusedAt: 1,
        },
      ],
      primaryWorkspaceWindowId: 'primary',
      chatViews: [ownView('ws-chat')],
      activeChat: k('ws-chat'),
    }),
    now: () => clock,
  })
  const service = createWorkspaceSyncService({ registry, now: () => clock })
  const heard: string[] = []
  service.subscribeEvents((event) => heard.push(event.type))

  const titled = service.renameWorkspace('ws-chat', 'Fix the upload retry', true, 'system')
  assert.equal(titled.ok, true)
  assert.equal(registry.getRecord('ws-chat')?.name, 'Fix the upload retry')
  assert.equal(registry.getRecord('ws-chat')?.titleLocked, true)
  assert.deepEqual(heard, ['workspace.renamed'], 'every window hears it, as it hears any main write')

  // A rename the person typed before main's title landed, still on its way
  // from their window, is not stale: main's title took no stamp of its own.
  clock += 5_000
  const typed = service.dispatch({
    sourceWindowId: 'primary',
    command: {
      type: 'workspace.rename',
      payload: { workspaceId: 'ws-chat', name: 'Upload work', titleLocked: true, editedAt: 19_000 },
    },
  })
  assert.equal(typed.ok, true)
  assert.equal(registry.getRecord('ws-chat')?.name, 'Upload work')

  assert.equal(service.renameWorkspace('ws-gone', 'Anything', true, 'system').ok, false)
  assert.equal(service.renameWorkspace('ws-chat', '   ', true, 'system').ok, false)
})

test('a field main clears reaches every window as cleared, though events travel as JSON', () => {
  const agent = { ...defaultAgent('agent-1'), chatStartupPrompt: 'fix the build' }
  const record: Workspace = {
    id: 'ws-one',
    name: 'ws-one',
    mode: 'standard',
    folderPath: null,
    templateId: 'standard-test',
    agents: { 'agent-1': agent },
    worktreeState: { containerPath: null, entries: {}, updatedAt: null },
  } as unknown as Workspace
  const registry = createWorkspaceRegistryService({
    addressing: testChatViewAddressing(),
    store: createInMemoryWorkspaceRegistryStore({
      ...emptyWorkspaceRegistryFile(1),
      revision: 1,
      workspaces: [toWorkspaceRegistryRecord(record, 1)],
    }),
    now: () => 1234,
  })
  const service = createWorkspaceSyncService({ registry, now: () => 1234 })
  const before = service.getSnapshot().sequence
  assert.equal(service.updateWorkspaceAgent('ws-one', 'agent-1', { chatStartupPrompt: undefined }, 'ui').ok, true)
  assert.equal(registry.getRecord('ws-one')?.agents['agent-1']?.chatStartupPrompt, undefined)
  // As a window reads the event: off the wire, then applied to its own copy.
  const [event] = JSON.parse(JSON.stringify(service.getEventsAfter(before))) as Array<{
    payload: { patch: Record<string, unknown> }
  }>
  const windowCopy = { ...agent }
  applyAgentPatch(windowCopy, event!.payload.patch)
  assert.equal('chatStartupPrompt' in windowCopy, false, 'the window still holds the cleared first message')
})

test('a waiting view is placed when its route answers, and goes only when its machine is forgotten', () => {
  const route = 'tailnet:desk-b'
  const deskB = 'env-desk-b-00000000000001'
  const waiting: ChatView = { ...ownView('chat-b'), key: `waiting:${route}|chat-b`, route, environmentId: null }
  const registry = createWorkspaceRegistryService({
    addressing: testChatViewAddressing(),
    store: createInMemoryWorkspaceRegistryStore({
      ...emptyWorkspaceRegistryFile(1),
      revision: 1,
      chatViews: [ownView('ws-one'), waiting],
      workspaceWindows: [
        {
          ...emptyWorkspaceRegistryFile(1).workspaceWindows[0]!,
          chats: [k('ws-one'), waiting.key],
          activeChat: waiting.key,
        },
      ],
      activeChat: waiting.key,
    }),
    now: () => 1234,
  })
  const service = createWorkspaceSyncService({ registry, now: () => 1234 })
  const windowOf = () => service.getSnapshot().state.workspaceWindows[0]!

  const unnamed = service.dispatch({
    sourceWindowId: 'primary',
    command: { type: 'chat_view.place', payload: { route } },
  })
  assert.equal(unnamed.ok, false)
  assert.equal(unnamed.reason, 'invalid_environment_id')
  const placed = service.dispatch({
    sourceWindowId: 'primary',
    command: { type: 'chat_view.place', payload: { route, environmentId: deskB } },
  })
  assert.equal(placed.ok, true)
  assert.equal(placed.event.type, 'chat_view.placed')
  assert.deepEqual(windowOf().chats, [k('ws-one'), `${deskB}:chat-b`], 'it keeps its place in its window')
  assert.equal(windowOf().activeChat, `${deskB}:chat-b`)
  assert.equal(service.getSnapshot().state.activeChat, `${deskB}:chat-b`)
  assert.equal(registry.getState().chatViews[1]?.environmentId, deskB)

  // A second answer finds nothing waiting: no event, and the sequence stays.
  const sequence = service.getSnapshot().sequence
  const again = service.dispatch({
    sourceWindowId: 'primary',
    command: { type: 'chat_view.place', payload: { route, environmentId: deskB } },
  })
  assert.equal(again.ok, false)
  assert.equal(again.reason, 'nothing_to_place')
  assert.equal(service.getSnapshot().sequence, sequence, 'a place that changes nothing is not an event')
  assert.deepEqual(windowOf().chats, [k('ws-one'), `${deskB}:chat-b`])

  // Forgetting the machine takes its views out of every window; its own chats stay.
  const forgotten = service.dispatch({
    sourceWindowId: 'primary',
    command: { type: 'chat_view.forget', payload: { route } },
  })
  assert.equal(forgotten.ok, true)
  assert.deepEqual(windowOf().chats, [k('ws-one')])
  assert.equal(windowOf().activeChat, k('ws-one'))
  assert.deepEqual(
    registry.getState().chatViews.map((view) => view.key),
    [k('ws-one')],
  )
  // Forgetting it again finds nothing to forget: no event either.
  const forgottenAgain = service.dispatch({
    sourceWindowId: 'primary',
    command: { type: 'chat_view.forget', payload: { route } },
  })
  assert.equal(forgottenAgain.ok, false)
  assert.equal(forgottenAgain.reason, 'nothing_to_forget')
  assert.equal(service.getSnapshot().sequence, sequence + 1)
})

test("a window's forget takes views only: which Studios' data goes is never a window's to say", () => {
  const route = 'tailnet:desk-b'
  const deskB = 'env-desk-b-00000000000001'
  const registry = createWorkspaceRegistryService({
    addressing: testChatViewAddressing(),
    store: createInMemoryWorkspaceRegistryStore({
      ...emptyWorkspaceRegistryFile(1),
      revision: 1,
      chatViews: [ownView('ws-one'), { ...ownView('chat-b'), key: `${deskB}:chat-b`, route, environmentId: deskB }],
    }),
    now: () => 1234,
  })
  const service = createWorkspaceSyncService({ registry, now: () => 1234 })
  const forgotten = service.dispatch({
    sourceWindowId: 'primary',
    command: { type: 'chat_view.forget', payload: { route, environmentIds: [deskB] } },
  })
  assert.equal(forgotten.ok, true)
  assert.deepEqual(forgotten.ok && forgotten.event.payload, { route })
})

test("a machine's owner records its removal, with the Studio it reached, even with no view of it left", () => {
  const route = 'ssh:build-box'
  const box = 'env-build-box-0000000001'
  const registry = createWorkspaceRegistryService({
    addressing: testChatViewAddressing(),
    store: createInMemoryWorkspaceRegistryStore({
      ...emptyWorkspaceRegistryFile(1),
      revision: 1,
      chatViews: [ownView('ws-one'), { ...ownView('chat-b'), key: `${box}:chat-b`, route, environmentId: box }],
      workspaceWindows: [
        { ...emptyWorkspaceRegistryFile(1).workspaceWindows[0]!, chats: [k('ws-one'), `${box}:chat-b`] },
      ],
    }),
    now: () => 1234,
  })
  const service = createWorkspaceSyncService({ registry, now: () => 1234 })
  const heard: unknown[] = []
  service.subscribeEvents((event) => heard.push(event.payload))

  // No window asked: the machine's owner (main) records it once the removal went.
  const removed = service.forgetChatViews(route, [box, box], 'system')
  assert.equal(removed.ok, true)
  assert.deepEqual(heard, [{ route, environmentIds: [box] }], 'every window hears which Studio went')
  assert.deepEqual(
    registry.getState().chatViews.map((view) => view.key),
    [k('ws-one')],
  )
  // A window's list may still hold the machine's chats with no view of them left: still said.
  assert.equal(service.forgetChatViews(route, [box], 'system').ok, true)
  // Nothing of it named, and no view: still recorded, so no removal is lost.
  assert.equal(service.forgetChatViews(route, [], 'system').ok, true)
  // A name that is not an id is dropped, and the rest of the forget stands.
  assert.equal(service.forgetChatViews(route, ['not an id', box], 'system').ok, true)
  assert.deepEqual(heard.at(-1), { route, environmentIds: [box] })
  assert.equal(heard.length, 4)
})

test('a command naming a view by a key the registry has since changed reaches that view', () => {
  const route = 'tailnet:desk-b'
  const deskB = 'env-desk-b-00000000000001'
  const waitingKey = `waiting:${route}|chat-b`
  const address = `${deskB}:chat-b`
  const waiting: ChatView = { ...ownView('chat-b'), key: waitingKey, route, environmentId: null }
  const other: ChatView = { ...ownView('chat-c'), key: `waiting:${route}|chat-c`, route, environmentId: null }
  // The route has answered in this registry's addressing for the reverse case below.
  const known: Record<string, string> = {}
  const registry = createWorkspaceRegistryService({
    addressing: {
      ownEnvironmentId: () => TEST_OWN_ENVIRONMENT_ID,
      environmentOfRoute: (asked) => known[asked] ?? null,
    },
    store: createInMemoryWorkspaceRegistryStore({
      ...emptyWorkspaceRegistryFile(1),
      revision: 1,
      chatViews: [ownView('ws-one'), waiting, other],
      workspaceWindows: [
        {
          ...emptyWorkspaceRegistryFile(1).workspaceWindows[0]!,
          chats: [k('ws-one'), waitingKey, other.key],
          activeChat: k('ws-one'),
        },
      ],
      activeChat: k('ws-one'),
    }),
    now: () => 1234,
  })
  const service = createWorkspaceSyncService({ registry, now: () => 1234 })
  const windowOf = () => service.getSnapshot().state.workspaceWindows[0]!
  const layout = { global: {}, layout: { type: 'row', children: [] } }

  // A window guessed the address from its own environment list before the
  // registry placed anything: the view still waiting here takes it.
  known[route] = deskB
  const early = service.dispatch({
    sourceWindowId: 'primary',
    command: {
      type: 'workspace.update_layout',
      payload: { chat: `${deskB}:chat-c`, layoutModel: layout, editedAt: 5 },
    },
  })
  assert.equal(early.ok, true, early.ok ? '' : early.reason)
  assert.equal(early.ok && early.event.type === 'workspace.layout_updated' && early.event.payload.chat, other.key)

  // The registry placed the views; a window that had not applied it yet
  // still names the waiting key, and reaches the placed view.
  assert.equal(
    service.dispatch({
      sourceWindowId: 'primary',
      command: { type: 'chat_view.place', payload: { route, environmentId: deskB } },
    }).ok,
    true,
  )
  const active = service.dispatch({
    sourceWindowId: 'primary',
    command: { type: 'workspace_window.set_active', payload: { windowId: 'primary', chat: waitingKey } },
  })
  assert.equal(active.ok, true, active.ok ? '' : active.reason)
  assert.equal(windowOf().activeChat, address)
  const laidOut = service.dispatch({
    sourceWindowId: 'primary',
    command: { type: 'workspace.update_layout', payload: { chat: waitingKey, layoutModel: layout, editedAt: 9 } },
  })
  assert.equal(laidOut.ok, true, laidOut.ok ? '' : laidOut.reason)
  assert.equal(registry.getState().chatViews.find((view) => view.key === address)?.layoutEditedAt, 9)
  const moved = service.dispatch({
    sourceWindowId: 'primary',
    command: {
      type: 'workspace.move_to_window',
      payload: { chat: waitingKey, fromWindowId: 'primary', toWindowId: 'w2', makeActive: true },
    },
  })
  assert.equal(moved.ok, true, moved.ok ? '' : moved.reason)
  assert.deepEqual(service.getSnapshot().state.workspaceWindows.find((each) => each.id === 'w2')?.chats, [address])

  // A key that names no chat here is still refused.
  const unknown = service.dispatch({
    sourceWindowId: 'primary',
    command: { type: 'workspace_window.set_active', payload: { windowId: 'primary', chat: `waiting:${route}|nope` } },
  })
  assert.equal(unknown.ok, false)
})

test('a create of a record standing for another machine’s chat is refused: that chat opens by its address', () => {
  const registry = createWorkspaceRegistryService({
    addressing: testChatViewAddressing(),
    store: createInMemoryWorkspaceRegistryStore({ ...emptyWorkspaceRegistryFile(1), revision: 1 }),
    now: () => 1234,
  })
  const service = createWorkspaceSyncService({ registry, now: () => 1234 })
  const attached = {
    id: 'attached-1',
    name: 'Their chat',
    mode: 'standard',
    folderPath: null,
    templateId: 'solo',
    agents: {},
    worktreeState: { containerPath: null, entries: {}, updatedAt: null },
    createdAt: 1,
    remoteOrigin: {
      connectionId: 'desk-b',
      machineName: 'mac-mini',
      workspaceId: 'c-1',
      sessionId: 'conversation:c-1:a-1',
    },
  }
  const created = service.dispatch({
    sourceWindowId: 'primary',
    command: {
      type: 'workspace.created',
      payload: { workspace: attached, windowId: 'primary', insert: { kind: 'folder_head', folderPath: null } },
    } as never,
  })
  assert.equal(created.ok, false)
  assert.equal(!created.ok && created.reason, 'remote_origin_retired')
  assert.deepEqual(registry.getState().workspaces, [])
  assert.deepEqual(registry.getState().chatViews, [])
})

test('a create an older window queued with a record of an SSH or WSL chat is made this computer’s chat, without it', () => {
  const registry = createWorkspaceRegistryService({
    addressing: testChatViewAddressing(),
    store: createInMemoryWorkspaceRegistryStore({ ...emptyWorkspaceRegistryFile(1), revision: 1 }),
    now: () => 1234,
  })
  const service = createWorkspaceSyncService({ registry, now: () => 1234 })
  const queued = {
    id: 'ws-wsl',
    name: 'Terminals',
    mode: 'standard',
    folderPath: null,
    templateId: 'solo',
    agents: {},
    worktreeState: { containerPath: null, entries: {}, updatedAt: null },
    createdAt: 1,
    hostId: 'wsl:Ubuntu',
    environment: { kind: 'wsl', id: 'Ubuntu', label: 'WSL: Ubuntu' },
  }
  const created = service.dispatch({
    sourceWindowId: 'primary',
    command: {
      type: 'workspace.created',
      payload: { workspace: queued, windowId: 'primary', insert: { kind: 'folder_head', folderPath: null } },
    } as never,
  })
  assert.equal(created.ok, true)
  const [record] = registry.getState().workspaces
  assert.equal(record?.id, 'ws-wsl')
  assert.equal('environment' in (record ?? {}), false, 'the retired field is not kept')
  assert.equal(record?.hostId, 'wsl:Ubuntu', 'where its terminals run is kept')
})

test('a waiting key whose view was merged into another route’s view of the chat reaches the merged view', () => {
  // One machine, paired and saved over SSH: its chat c-1 has a placed view by
  // the paired route and a view still waiting on the SSH route.
  const deskB = 'env-desk-b-00000000000001'
  const address = `${deskB}:c-1`
  const placed: ChatView = { ...ownView('c-1'), key: address, route: 'tailnet:desk-b', environmentId: deskB }
  const waitingKey = 'waiting:ssh:box1|c-1'
  const waiting: ChatView = { ...ownView('c-1'), key: waitingKey, route: 'ssh:box1', environmentId: null }
  const registry = createWorkspaceRegistryService({
    addressing: testChatViewAddressing({ 'tailnet:desk-b': deskB, 'ssh:box1': deskB }),
    store: createInMemoryWorkspaceRegistryStore({
      ...emptyWorkspaceRegistryFile(1),
      revision: 1,
      chatViews: [placed, waiting],
      workspaceWindows: [
        {
          ...emptyWorkspaceRegistryFile(1).workspaceWindows[0]!,
          chats: [address, waitingKey],
          activeChat: address,
          lastFocusedAt: 5,
        },
      ],
      activeChat: address,
    }),
    now: () => 1234,
  })
  const service = createWorkspaceSyncService({ registry, now: () => 1234 })
  // The SSH route answers: its view merges into the placed one, which keeps the paired route.
  assert.equal(
    service.dispatch({
      sourceWindowId: 'primary',
      command: { type: 'chat_view.place', payload: { route: 'ssh:box1', environmentId: deskB } },
    }).ok,
    true,
  )
  assert.deepEqual(
    registry.getState().chatViews.map((view) => [view.key, view.route]),
    [[address, 'tailnet:desk-b']],
  )
  // A layout the window queued under the SSH view's old key reaches the merged view.
  const layout = { global: {}, layout: { type: 'row', children: [] } }
  const laidOut = service.dispatch({
    sourceWindowId: 'primary',
    command: { type: 'workspace.update_layout', payload: { chat: waitingKey, layoutModel: layout, editedAt: 9 } },
  })
  assert.equal(laidOut.ok, true, laidOut.ok ? '' : laidOut.reason)
  assert.equal(registry.getState().chatViews[0]?.layoutEditedAt, 9)
})

test('a guessed address two waiting views could be is the one the command’s window holds, and refused when neither', () => {
  const deskB = 'env-desk-b-00000000000001'
  const address = `${deskB}:c-1`
  const paired: ChatView = {
    ...ownView('c-1'),
    key: 'waiting:tailnet:desk-b|c-1',
    route: 'tailnet:desk-b',
    environmentId: null,
  }
  const ssh: ChatView = { ...ownView('c-1'), key: 'waiting:ssh:box1|c-1', route: 'ssh:box1', environmentId: null }
  const window = (id: string, chats: string[]) => ({
    ...emptyWorkspaceRegistryFile(1).workspaceWindows[0]!,
    id,
    kind: id === 'primary' ? ('primary' as const) : ('detached' as const),
    chats,
    activeChat: chats[0] ?? null,
  })
  const registry = createWorkspaceRegistryService({
    addressing: testChatViewAddressing({ 'tailnet:desk-b': deskB, 'ssh:box1': deskB }),
    store: createInMemoryWorkspaceRegistryStore({
      ...emptyWorkspaceRegistryFile(1),
      revision: 1,
      chatViews: [ownView('ws-one'), paired, ssh, ownView('ws-two')],
      workspaceWindows: [
        window('primary', [k('ws-one'), paired.key]),
        window('w2', [ssh.key]),
        window('w3', [k('ws-two')]),
      ],
      activeChat: k('ws-one'),
    }),
    now: () => 1234,
  })
  const service = createWorkspaceSyncService({ registry, now: () => 1234 })
  const layout = { global: {}, layout: { type: 'row', children: [] } }
  const layOut = (sourceWindowId: string, editedAt: number) =>
    service.dispatch({
      sourceWindowId,
      command: { type: 'workspace.update_layout', payload: { chat: address, layoutModel: layout, editedAt } },
    })
  const fromW2 = layOut('w2', 7)
  assert.equal(fromW2.ok, true, fromW2.ok ? '' : fromW2.reason)
  assert.equal(fromW2.ok && fromW2.event.type === 'workspace.layout_updated' && fromW2.event.payload.chat, ssh.key)
  assert.equal(
    registry.getState().chatViews.find((view) => view.key === paired.key)?.layoutEditedAt,
    paired.layoutEditedAt,
  )
  // A window holding neither cannot say which: nothing is overwritten.
  const fromW3 = layOut('w3', 8)
  assert.equal(fromW3.ok, false)
  assert.equal(!fromW3.ok && fromW3.reason, 'unknown_chat_view')
})

test('a guessed address never overwrites another window’s view of the same chat', () => {
  // One machine, paired and saved over SSH: window A holds the chat placed by
  // the paired route, window B still holds a view waiting on the SSH route.
  const deskB = 'env-desk-b-00000000000001'
  const address = `${deskB}:c-1`
  const placed: ChatView = {
    ...ownView('c-1'),
    key: address,
    route: 'tailnet:desk-b',
    environmentId: deskB,
    layoutEditedAt: 3,
  }
  const waiting: ChatView = { ...ownView('c-1'), key: 'waiting:ssh:box1|c-1', route: 'ssh:box1', environmentId: null }
  const window = (id: string, chats: string[]) => ({
    ...emptyWorkspaceRegistryFile(1).workspaceWindows[0]!,
    id,
    kind: id === 'primary' ? ('primary' as const) : ('detached' as const),
    chats,
    activeChat: chats[0] ?? null,
  })
  const registry = createWorkspaceRegistryService({
    addressing: testChatViewAddressing({ 'tailnet:desk-b': deskB, 'ssh:box1': deskB }),
    store: createInMemoryWorkspaceRegistryStore({
      ...emptyWorkspaceRegistryFile(1),
      revision: 1,
      chatViews: [placed, waiting],
      workspaceWindows: [window('primary', [address]), window('w2', [waiting.key])],
      activeChat: address,
    }),
    now: () => 1234,
  })
  const service = createWorkspaceSyncService({ registry, now: () => 1234 })
  const layout = { global: {}, layout: { type: 'row', children: [] } }
  const fromB = service.dispatch({
    sourceWindowId: 'w2',
    command: { type: 'workspace.update_layout', payload: { chat: address, layoutModel: layout, editedAt: 9 } },
  })
  assert.equal(fromB.ok, true, fromB.ok ? '' : fromB.reason)
  assert.equal(fromB.ok && fromB.event.type === 'workspace.layout_updated' && fromB.event.payload.chat, waiting.key)
  assert.equal(
    registry.getState().chatViews.find((view) => view.key === address)?.layoutEditedAt,
    3,
    'A’s view is untouched',
  )
})

test('a layout queued by the window whose view lost a merge is refused, and the kept view keeps its layout', () => {
  const deskB = 'env-desk-b-00000000000001'
  const address = `${deskB}:c-1`
  const placed: ChatView = {
    ...ownView('c-1'),
    key: address,
    route: 'tailnet:desk-b',
    environmentId: deskB,
    layoutEditedAt: 3,
  }
  const waitingKey = 'waiting:ssh:box1|c-1'
  const waiting: ChatView = { ...ownView('c-1'), key: waitingKey, route: 'ssh:box1', environmentId: null }
  const window = (id: string, chats: string[], lastFocusedAt: number) => ({
    ...emptyWorkspaceRegistryFile(1).workspaceWindows[0]!,
    id,
    kind: id === 'primary' ? ('primary' as const) : ('detached' as const),
    chats,
    activeChat: chats[0] ?? null,
    lastFocusedAt,
  })
  const registry = createWorkspaceRegistryService({
    addressing: testChatViewAddressing({ 'tailnet:desk-b': deskB, 'ssh:box1': deskB }),
    store: createInMemoryWorkspaceRegistryStore({
      ...emptyWorkspaceRegistryFile(1),
      revision: 1,
      chatViews: [ownView('ws-one'), placed, waiting],
      workspaceWindows: [window('primary', [k('ws-one'), address], 9), window('w2', [waitingKey], 1)],
      activeChat: address,
    }),
    now: () => 1234,
  })
  const service = createWorkspaceSyncService({ registry, now: () => 1234 })
  // The SSH route answers: the views merge, and window A (focused last) keeps its own.
  assert.equal(
    service.dispatch({
      sourceWindowId: 'primary',
      command: { type: 'chat_view.place', payload: { route: 'ssh:box1', environmentId: deskB } },
    }).ok,
    true,
  )
  const layout = { global: {}, layout: { type: 'row', children: [] } }
  const queued = service.dispatch({
    sourceWindowId: 'w2',
    command: { type: 'workspace.update_layout', payload: { chat: waitingKey, layoutModel: layout, editedAt: 9 } },
  })
  assert.equal(queued.ok, false)
  assert.equal(!queued.ok && queued.reason, 'unknown_chat_view')
  assert.equal(registry.getState().chatViews.find((view) => view.key === address)?.layoutEditedAt, 3)
})

test('an open of a chat another window holds brings it to this window, and carries the agent to bring forward there', () => {
  const deskB = 'env-desk-b-00000000000001'
  const held: ChatView = { ...ownView('c-1'), key: `${deskB}:c-1`, route: 'tailnet:desk-b', environmentId: deskB }
  const window = (id: string, chats: string[]) => ({
    ...emptyWorkspaceRegistryFile(1).workspaceWindows[0]!,
    id,
    kind: id === 'primary' ? ('primary' as const) : ('detached' as const),
    chats,
    activeChat: chats[0] ?? null,
  })
  const registry = createWorkspaceRegistryService({
    addressing: testChatViewAddressing({ 'tailnet:desk-b': deskB }),
    store: createInMemoryWorkspaceRegistryStore({
      ...emptyWorkspaceRegistryFile(1),
      revision: 1,
      chatViews: [ownView('ws-one'), held],
      workspaceWindows: [window('primary', [k('ws-one')]), window('w2', [held.key])],
      activeChat: k('ws-one'),
    }),
    now: () => 1234,
  })
  const service = createWorkspaceSyncService({ registry, now: () => 1234 })
  const opened = service.dispatch({
    sourceWindowId: 'primary',
    command: {
      type: 'chat_view.open',
      payload: {
        chat: { chatId: 'c-1', route: 'tailnet:desk-b', environmentId: deskB },
        windowId: 'primary',
        activate: true,
        revealAgent: { agentId: 'agent-2', name: 'Heron' },
      },
    },
  })
  assert.equal(opened.ok, true, opened.ok ? '' : opened.reason)
  assert.deepEqual(opened.ok && opened.event.type === 'chat_view.opened' && opened.event.payload.revealAgent, {
    agentId: 'agent-2',
    name: 'Heron',
  })
  assert.ok(
    service
      .getSnapshot()
      .state.workspaceWindows.find((each) => each.id === 'primary')
      ?.chats.includes(held.key),
  )
})

test('chat_view.close takes a view out of its window and the registry; refused for a view nobody has', () => {
  const deskB = 'env-desk-b-00000000000001'
  const paired: ChatView = {
    ...ownView('chat-b'),
    key: `${deskB}:chat-b`,
    route: 'tailnet:desk-b',
    environmentId: deskB,
  }
  const registry = createWorkspaceRegistryService({
    addressing: testChatViewAddressing({ 'tailnet:desk-b': deskB }),
    store: createInMemoryWorkspaceRegistryStore({
      ...emptyWorkspaceRegistryFile(1),
      revision: 1,
      chatViews: [ownView('ws-one'), paired],
      workspaceWindows: [
        { ...emptyWorkspaceRegistryFile(1).workspaceWindows[0]!, chats: [k('ws-one')], activeChat: k('ws-one') },
        {
          ...emptyWorkspaceRegistryFile(1).workspaceWindows[0]!,
          id: 'w2',
          kind: 'detached',
          chats: [paired.key],
          activeChat: paired.key,
        },
      ],
      activeChat: paired.key,
    }),
    now: () => 1234,
  })
  const service = createWorkspaceSyncService({ registry, now: () => 1234 })
  const close = (chat: string) =>
    service.dispatch({ sourceWindowId: 'w2', command: { type: 'chat_view.close', payload: { chat } } })

  const closed = close(paired.key)
  assert.equal(closed.ok, true, closed.ok ? '' : closed.reason)
  assert.equal(closed.ok && closed.event.type, 'chat_view.closed')
  assert.deepEqual(
    registry.getState().chatViews.map((view) => view.key),
    [k('ws-one')],
  )
  // Its detached window held nothing else, and went, as one whose last chat moves out does.
  assert.deepEqual(
    service.getSnapshot().state.workspaceWindows.map((each) => each.id),
    ['primary'],
  )
  assert.notEqual(service.getSnapshot().state.activeChat, paired.key)

  const again = close(paired.key)
  assert.equal(again.ok, false)
  assert.equal(!again.ok && again.reason, 'unknown_chat_view')
})

test('a chat with no view opens by its address: the registry makes its view in that window, once', () => {
  // An SSH machine's chat, with no record and no view here.
  const ssh = 'env-box1-0000000000000001'
  const base = {
    id: 'ws-one',
    name: 'ws-one',
    mode: 'standard',
    folderPath: null,
    templateId: 'solo',
    agents: {},
    worktreeState: { containerPath: null, entries: {}, updatedAt: null },
    createdAt: 1,
  } as unknown as Workspace
  const registry = createWorkspaceRegistryService({
    addressing: testChatViewAddressing({ 'ssh:box1': ssh }),
    store: createInMemoryWorkspaceRegistryStore({
      ...emptyWorkspaceRegistryFile(1),
      revision: 1,
      workspaces: ['ws-one', 'ws-two'].map((id) => toWorkspaceRegistryRecord({ ...base, id, name: id }, 1)),
      chatViews: [ownView('ws-one'), ownView('ws-two')],
      workspaceWindows: [
        { ...emptyWorkspaceRegistryFile(1).workspaceWindows[0]!, chats: [k('ws-one')], activeChat: k('ws-one') },
        {
          ...emptyWorkspaceRegistryFile(1).workspaceWindows[0]!,
          id: 'w2',
          kind: 'detached',
          chats: [k('ws-two')],
          activeChat: k('ws-two'),
        },
      ],
      activeChat: k('ws-one'),
    }),
    now: () => 1234,
  })
  const service = createWorkspaceSyncService({ registry, now: () => 1234 })
  const open = (windowId: string, activate = true) =>
    service.dispatch({
      sourceWindowId: 'primary',
      command: {
        type: 'chat_view.open',
        payload: { chat: { chatId: 'c-1', route: 'ssh:box1', environmentId: null }, windowId, activate },
      },
    })

  const opened = open('primary')
  assert.equal(opened.ok, true, opened.ok ? '' : opened.reason)
  assert.equal(opened.ok && opened.event.type, 'chat_view.opened')
  const window = (id: string) => service.getSnapshot().state.workspaceWindows.find((each) => each.id === id)!
  assert.deepEqual(window('primary').chats, [k('ws-one'), `${ssh}:c-1`], 'at its address, which its route answered as')
  assert.equal(window('primary').activeChat, `${ssh}:c-1`)
  const view = registry.getState().chatViews.find((each) => each.key === `${ssh}:c-1`)!
  assert.deepEqual(view.layoutModel, { global: {}, layout: { type: 'row', children: [] } }, 'an empty layout')
  assert.equal(view.layoutEditedAt, 0, "the window's first layout wins")

  // Opening it in another window moves the same view; there is still one.
  assert.equal(open('w2', false).ok, true)
  assert.deepEqual(window('primary').chats, [k('ws-one')])
  assert.equal(window('primary').activeChat, k('ws-one'))
  assert.deepEqual(window('w2').chats, [k('ws-two'), `${ssh}:c-1`])
  assert.equal(registry.getState().chatViews.filter((each) => each.chatId === 'c-1').length, 1)

  // A window closed before the open arrived is not brought back; only
  // the new-window path, which says so, makes the window it opens in.
  const closed = service.dispatch({
    sourceWindowId: 'w2',
    command: { type: 'workspace_window.close', payload: { windowId: 'w2', fallbackWindowId: 'primary' } },
  })
  assert.equal(closed.ok, true)
  const stale = open('w2')
  assert.equal(stale.ok, false)
  assert.equal(!stale.ok && stale.reason, 'unknown_window')
  assert.equal(
    service.getSnapshot().state.workspaceWindows.some((each) => each.id === 'w2'),
    false,
  )
  const fresh = service.dispatch({
    sourceWindowId: 'primary',
    command: {
      type: 'chat_view.open',
      payload: {
        chat: { chatId: 'c-1', route: 'ssh:box1', environmentId: null },
        windowId: 'w3',
        activate: true,
        newWindow: true,
      },
    },
  })
  assert.equal(fresh.ok, true)
  assert.deepEqual(window('w3').chats, [`${ssh}:c-1`])

  // A route that does not read is refused.
  const bad = service.dispatch({
    sourceWindowId: 'primary',
    command: {
      type: 'chat_view.open',
      payload: { chat: { chatId: 'c-1', route: 'tailnet:has space', environmentId: null }, windowId: 'primary' },
    },
  })
  assert.equal(bad.ok, false)
  assert.equal(!bad.ok && bad.reason, 'invalid_route')
})

test('an open of this Studio’s removed chat is refused; another machine’s chat opens by its address alone', () => {
  const ssh = 'env-box1-0000000000000001'
  const record = (id: string, extra: Partial<Workspace> = {}): Workspace =>
    ({
      id,
      name: id,
      mode: 'standard',
      folderPath: null,
      templateId: 'solo',
      agents: {},
      worktreeState: { containerPath: null, entries: {}, updatedAt: null },
      createdAt: 1,
      ...extra,
    }) as Workspace
  const registry = createWorkspaceRegistryService({
    addressing: testChatViewAddressing({ 'ssh:box1': ssh }),
    store: createInMemoryWorkspaceRegistryStore({
      ...emptyWorkspaceRegistryFile(1),
      revision: 1,
      workspaces: [toWorkspaceRegistryRecord(record('ws-one'), 1)],
      chatViews: [ownView('ws-one')],
      workspaceWindows: [
        { ...emptyWorkspaceRegistryFile(1).workspaceWindows[0]!, chats: [k('ws-one')], activeChat: k('ws-one') },
      ],
      activeChat: k('ws-one'),
    }),
    now: () => 1234,
  })
  const service = createWorkspaceSyncService({ registry, now: () => 1234 })
  const open = (chat: { chatId: string; route: string | null }) =>
    service.dispatch({
      sourceWindowId: 'primary',
      command: { type: 'chat_view.open', payload: { chat: { ...chat, environmentId: null }, windowId: 'primary' } },
    })

  // This Studio's chat, removed while a window still offered it.
  assert.equal(service.removeWorkspace('ws-one', 'ui').ok, true)
  const removed = open({ chatId: 'ws-one', route: null })
  assert.equal(removed.ok, false)
  assert.equal(!removed.ok && removed.reason, 'no_chat_record')

  assert.deepEqual(registry.getState().chatViews, [])

  // Another machine's chat is that machine's: it opens at its address with
  // no record here.
  const elsewhere = open({ chatId: 'c-1', route: 'ssh:box1' })
  assert.equal(elsewhere.ok, true, elsewhere.ok ? '' : elsewhere.reason)
  assert.deepEqual(
    registry.getState().chatViews.map((view) => view.key),
    [`${ssh}:c-1`],
  )
})

test('a removal ends what the chat held, whatever a caller adds to it: no flag keeps its worktree lease or sessions', () => {
  const chat = {
    id: 'c-1',
    name: 'c-1',
    mode: 'standard',
    folderPath: null,
    templateId: 'solo',
    agents: { 'a-1': defaultAgent('a-1') },
    worktreeState: { containerPath: null, entries: {}, updatedAt: null },
    createdAt: 1,
  } as unknown as Workspace
  const registry = createWorkspaceRegistryService({
    addressing: testChatViewAddressing({}),
    store: createInMemoryWorkspaceRegistryStore({
      ...emptyWorkspaceRegistryFile(1),
      revision: 1,
      workspaces: [toWorkspaceRegistryRecord(chat, 1)],
    }),
    now: () => 1234,
  })
  const service = createWorkspaceSyncService({ registry, now: () => 1234 })
  const agent = service.dispatch({
    sourceWindowId: 'primary',
    command: {
      type: 'workspace.update_agent',
      payload: { workspaceId: 'c-1', agentId: 'a-1', patch: null, configEditedAt: 2000, recordOnly: true },
    } as never,
  })
  assert.ok(agent.ok)
  assert.equal((agent.event.payload as Record<string, unknown>).recordOnly, undefined)
  const removed = service.dispatch({
    sourceWindowId: 'primary',
    command: { type: 'workspace.remove', payload: { workspaceId: 'c-1', recordOnly: true } } as never,
  })
  assert.ok(removed.ok)
  assert.equal((removed.event.payload as Record<string, unknown>).recordOnly, undefined)
})

test('a removal is kept for windows that were not open, across a restart, and lapses after its bound', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'removed-environments-'))
  try {
    const box = 'env-build-box-0000000001'
    let clock = 1_000_000
    const open = () => {
      const registry = createWorkspaceRegistryService({
        addressing: testChatViewAddressing(),
        store: createWorkspaceRegistryStore({ database: testDatabaseAt(dir) }),
        now: () => clock,
      })
      return { registry, service: createWorkspaceSyncService({ registry, now: () => clock }) }
    }
    const first = open()
    assert.equal(first.service.forgetChatViews('ssh:build-box', [box], 'system').ok, true)
    assert.deepEqual(first.service.getSnapshot().state.removedEnvironments, [
      { environmentId: box, removedAt: 1_000_000 },
    ])
    await first.registry.flush()

    // The app restarts: a window that starts now is still told.
    const again = open()
    assert.deepEqual(again.service.getSnapshot().state.removedEnvironments, [
      { environmentId: box, removedAt: 1_000_000 },
    ])
    // Thirty days on, the next change lets it go.
    clock += 31 * 24 * 60 * 60 * 1000
    again.service.forgetChatViews('ssh:other', [], 'system')
    assert.deepEqual(again.service.getSnapshot().state.removedEnvironments, [])
  } finally {
    await removeTestFolder(dir)
  }
})

test('a removal handed over twice under one id is recorded once', () => {
  const registry = createWorkspaceRegistryService({
    addressing: testChatViewAddressing(),
    store: createInMemoryWorkspaceRegistryStore({ ...emptyWorkspaceRegistryFile(1), revision: 1 }),
    now: () => 1234,
  })
  const service = createWorkspaceSyncService({ registry, now: () => 1234 })
  const heard: unknown[] = []
  service.subscribeEvents((event) => heard.push(event.payload))
  const box = 'env-build-box-0000000001'
  assert.equal(service.forgetChatViews('ssh:build-box', [box], 'system', 'removal-1').ok, true)
  const again = service.forgetChatViews('ssh:build-box', [box], 'system', 'removal-1')
  assert.equal(again.ok, false)
  assert.equal(again.reason, 'already_recorded')
  assert.deepEqual(heard, [{ route: 'ssh:build-box', environmentIds: [box], removalId: 'removal-1' }])
})
