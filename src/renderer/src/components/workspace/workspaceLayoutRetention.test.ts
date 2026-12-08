import assert from 'node:assert/strict'
import {
  computeRetainedWorkspaceLayoutIds,
  layerRetentionInputs,
  layersHoldingTerminals,
  WORKSPACE_LAYOUT_BUSY_RETAINED_LIMIT,
  WORKSPACE_LAYOUT_IDLE_UNLOAD_MS,
  WORKSPACE_LAYOUT_RETAINED_IDLE_CHAT_LIMIT,
  WORKSPACE_LAYOUT_RETAINED_INACTIVE_LIMIT,
  workspaceLayers,
} from './workspaceLayoutRetention'
import { test } from 'vitest'

test('workspaceLayoutRetention', async () => {
  const MINUTE = 60_000
  const NOW = 1_000_000
  const DEFAULT_INPUT = {
    visibleWorkspaceIds: ['active', 'recent', 'older', 'busy'],
    activeWorkspaceId: 'active',
    mountedWorkspaceIds: ['active', 'recent', 'older', 'busy'],
    busyWorkspaceIds: new Set<string>(),
    lastFocusedAtByWorkspaceId: {
      active: NOW,
      recent: NOW - 5 * MINUTE,
      older: NOW - 45 * MINUTE,
      busy: NOW - 60 * MINUTE,
    } as Record<string, number>,
    now: NOW,
    idleUnloadMs: 30 * MINUTE,
    inactiveLimit: 4,
    busyLimit: 8,
  }

  function compute(input: Partial<typeof DEFAULT_INPUT> = {}) {
    return computeRetainedWorkspaceLayoutIds({
      ...DEFAULT_INPUT,
      ...input,
    })
  }

  function assertRetained(ids: string[], input: Partial<typeof DEFAULT_INPUT> = {}) {
    assert.deepEqual(compute(input).retainedWorkspaceIds, ids)
  }

  assertRetained(['active', 'recent'], {
    mountedWorkspaceIds: ['active', 'recent', 'older'],
  })

  assertRetained(['active'], {
    mountedWorkspaceIds: ['active', 'removed'],
    visibleWorkspaceIds: ['active'],
    lastFocusedAtByWorkspaceId: {
      active: NOW,
      removed: NOW,
    },
  })
  assert.equal(
    compute({
      mountedWorkspaceIds: ['active', 'removed'],
      visibleWorkspaceIds: ['active'],
      lastFocusedAtByWorkspaceId: {
        active: NOW,
        removed: NOW,
      },
    }).evicted[0]?.reason,
    'not-visible',
  )

  assertRetained(['active', 'recent'], {
    mountedWorkspaceIds: ['active', 'recent', 'quiet-a', 'quiet-b'],
    visibleWorkspaceIds: ['active', 'recent', 'quiet-a', 'quiet-b'],
    lastFocusedAtByWorkspaceId: {
      active: NOW,
      recent: NOW - 1 * MINUTE,
      'quiet-a': NOW - 2 * MINUTE,
      'quiet-b': NOW - 3 * MINUTE,
    },
    inactiveLimit: 1,
  })
  assert.equal(
    compute({
      mountedWorkspaceIds: ['active', 'recent', 'quiet-a', 'quiet-b'],
      visibleWorkspaceIds: ['active', 'recent', 'quiet-a', 'quiet-b'],
      lastFocusedAtByWorkspaceId: {
        active: NOW,
        recent: NOW - 1 * MINUTE,
        'quiet-a': NOW - 2 * MINUTE,
        'quiet-b': NOW - 3 * MINUTE,
      },
      inactiveLimit: 1,
    }).evicted.find((entry) => entry.workspaceId === 'quiet-a')?.reason,
    'inactive-limit',
  )

  assertRetained(['active', 'busy'], {
    busyWorkspaceIds: new Set(['busy']),
    inactiveLimit: 0,
  })

  assertRetained(['active', 'busy-a'], {
    mountedWorkspaceIds: ['active', 'busy-a', 'busy-b'],
    visibleWorkspaceIds: ['active', 'busy-a', 'busy-b'],
    busyWorkspaceIds: new Set(['busy-a', 'busy-b']),
    lastFocusedAtByWorkspaceId: {
      active: NOW,
      'busy-a': NOW - 10 * MINUTE,
      'busy-b': NOW - 11 * MINUTE,
    },
    busyLimit: 1,
  })
  assert.equal(
    compute({
      mountedWorkspaceIds: ['active', 'busy-a', 'busy-b'],
      visibleWorkspaceIds: ['active', 'busy-a', 'busy-b'],
      busyWorkspaceIds: new Set(['busy-a', 'busy-b']),
      lastFocusedAtByWorkspaceId: {
        active: NOW,
        'busy-a': NOW - 10 * MINUTE,
        'busy-b': NOW - 11 * MINUTE,
      },
      busyLimit: 1,
    }).evicted.find((entry) => entry.workspaceId === 'busy-b')?.reason,
    'busy-limit',
  )

  assertRetained(['active'], {
    mountedWorkspaceIds: ['active', 'older'],
  })
  assert.equal(
    compute({
      mountedWorkspaceIds: ['active', 'older'],
    }).evicted.find((entry) => entry.workspaceId === 'older')?.reason,
    'expired',
  )

  // --- Production tuning (2026-06-13 progressive replay / retention) ---

  // Guard the shipped policy values so the memory tradeoff stays explicit.
  assert.equal(WORKSPACE_LAYOUT_IDLE_UNLOAD_MS, 60 * MINUTE)
  assert.equal(WORKSPACE_LAYOUT_RETAINED_INACTIVE_LIMIT, 4)
  assert.equal(WORKSPACE_LAYOUT_BUSY_RETAINED_LIMIT, 10)
  assert.equal(WORKSPACE_LAYOUT_RETAINED_IDLE_CHAT_LIMIT, 12)

  // At the production one-hour idle window, a layout idle for 45 minutes (which
  // expired under the old 30-minute window) is still retained, while one idle
  // past the hour expires.
  assertRetained(['active', 'older'], {
    mountedWorkspaceIds: ['active', 'older'],
    visibleWorkspaceIds: ['active', 'older'],
    lastFocusedAtByWorkspaceId: {
      active: NOW,
      older: NOW - 45 * MINUTE,
    },
    idleUnloadMs: WORKSPACE_LAYOUT_IDLE_UNLOAD_MS,
  })
  assert.equal(
    compute({
      mountedWorkspaceIds: ['active', 'stale'],
      visibleWorkspaceIds: ['active', 'stale'],
      lastFocusedAtByWorkspaceId: {
        active: NOW,
        stale: NOW - 65 * MINUTE,
      },
      idleUnloadMs: WORKSPACE_LAYOUT_IDLE_UNLOAD_MS,
    }).evicted.find((entry) => entry.workspaceId === 'stale')?.reason,
    'expired',
  )

  // The production busy cap of 10 retains the ten most-recently-focused busy
  // layouts and evicts the eleventh by busy-limit.
  {
    const busyIds = Array.from({ length: 11 }, (_, index) => `busy-${index}`)
    const mountedWorkspaceIds = ['active', ...busyIds]
    const lastFocusedAtByWorkspaceId: Record<string, number> = { active: NOW }
    busyIds.forEach((id, index) => {
      // busy-0 is most recent; busy-10 is least recent and should be evicted.
      lastFocusedAtByWorkspaceId[id] = NOW - (index + 1) * MINUTE
    })
    const input = {
      mountedWorkspaceIds,
      visibleWorkspaceIds: mountedWorkspaceIds,
      busyWorkspaceIds: new Set(busyIds),
      lastFocusedAtByWorkspaceId,
      busyLimit: WORKSPACE_LAYOUT_BUSY_RETAINED_LIMIT,
    }
    const result = compute(input)
    assert.equal(result.retainedWorkspaceIds.length, 1 + WORKSPACE_LAYOUT_BUSY_RETAINED_LIMIT)
    assert.equal(result.retainedWorkspaceIds.includes('busy-10'), false)
    assert.equal(result.evicted.find((entry) => entry.workspaceId === 'busy-10')?.reason, 'busy-limit')
  }

  console.log('workspaceLayoutRetention.test.ts: ok')
})

test('a chat started in the background is drawn as a warm hidden layer, never the active one', () => {
  const layers = workspaceLayers({
    visibleWorkspaceIds: ['started', 'open', 'a', 'b', 'c', 'gone-cold'],
    activeWorkspaceId: 'open',
    mountedWorkspaceIds: ['open', 'a', 'b', 'c', 'gone-cold'],
    startingWorkspaceIds: ['started', 'closed-meanwhile'],
    startsTerminalAgent: () => true,
    lastFocusedAtByWorkspaceId: { open: 50, a: 40, b: 30, c: 20, 'gone-cold': 10 },
    warmLimit: 3,
  })
  assert.deepEqual(layers.rendered, ['started', 'open', 'a', 'b', 'c', 'gone-cold'], 'mounted before it is retained')
  assert.deepEqual(
    [...layers.warm].sort(),
    ['a', 'b', 'c', 'started'],
    'warm on top of the recent ones, which it does not push out',
  )
  assert.equal(layers.warm.has('open'), false)
})

test('nothing starting: the active layer, the retained ones, the most recent warm', () => {
  const layers = workspaceLayers({
    visibleWorkspaceIds: ['open', 'a', 'b', 'unmounted'],
    activeWorkspaceId: 'open',
    mountedWorkspaceIds: ['a', 'b'],
    startingWorkspaceIds: [],
    startsTerminalAgent: () => true,
    lastFocusedAtByWorkspaceId: { a: 1, b: 2 },
    warmLimit: 1,
  })
  assert.deepEqual(layers.rendered, ['open', 'a', 'b'])
  assert.deepEqual([...layers.warm], ['b'])
})

test('only a chat starting a terminal agent is warm; one starting a conversation is only mounted', () => {
  const started = Array.from({ length: 12 }, (_, index) => `chat-${index}`)
  const layers = workspaceLayers({
    visibleWorkspaceIds: ['open', 'terminal', ...started],
    activeWorkspaceId: 'open',
    mountedWorkspaceIds: ['open'],
    startingWorkspaceIds: ['terminal', ...started],
    startsTerminalAgent: (workspaceId) => workspaceId === 'terminal',
    lastFocusedAtByWorkspaceId: {},
    warmLimit: 0,
  })
  assert.deepEqual(layers.rendered, ['open', 'terminal', ...started], 'every one is mounted, so its agent starts')
  assert.deepEqual([...layers.warm], ['terminal'], 'however many ⌘⏎ started, only the terminal one is composited')
})

test("a busy chat no record keeps (another machine's, held by address) stays mounted when the window switches away", () => {
  const NOW = 10_000_000
  const paired = 'env-desk-b-00000000000001:chat-9'
  const inputs = layerRetentionInputs({
    recordIds: ['mine'],
    viewOnlyLayerIds: [paired],
    activeRecordIds: [],
    browserLayerIds: [],
    sessionLayerIds: [],
    workingLayerIds: [paired],
    startingIds: [],
  })
  assert.deepEqual(inputs.visibleWorkspaceIds, ['mine', paired])
  const retained = computeRetainedWorkspaceLayoutIds({
    ...inputs,
    activeWorkspaceId: 'mine',
    mountedWorkspaceIds: ['mine', paired],
    lastFocusedAtByWorkspaceId: { mine: NOW, [paired]: NOW - 2 * WORKSPACE_LAYOUT_IDLE_UNLOAD_MS },
    now: NOW,
    idleUnloadMs: WORKSPACE_LAYOUT_IDLE_UNLOAD_MS,
    inactiveLimit: WORKSPACE_LAYOUT_RETAINED_INACTIVE_LIMIT,
    busyLimit: WORKSPACE_LAYOUT_BUSY_RETAINED_LIMIT,
  })
  assert.ok(retained.retainedWorkspaceIds.includes(paired), 'kept, as busy')
  // A browser tab in it holds it the same way.
  const browsing = layerRetentionInputs({
    recordIds: [],
    viewOnlyLayerIds: [paired],
    activeRecordIds: [],
    browserLayerIds: [paired],
    sessionLayerIds: [],
    workingLayerIds: [],
    startingIds: [],
  })
  assert.ok(browsing.busyWorkspaceIds.has(paired))
})

test('idle chats are kept in greater number than layouts that hold a terminal', () => {
  const NOW = 1_000_000
  // Newest first after the active one: chat, terminal, chat, terminal, and so on.
  const ids = Array.from({ length: 10 }, (_, index) => (index % 2 === 0 ? `chat-${index}` : `terminal-${index}`))
  const input = {
    visibleWorkspaceIds: ['active', ...ids],
    activeWorkspaceId: 'active',
    mountedWorkspaceIds: ['active', ...ids],
    busyWorkspaceIds: new Set<string>(),
    lastFocusedAtByWorkspaceId: Object.fromEntries(ids.map((id, index) => [id, NOW - (index + 1) * 1_000])),
    now: NOW,
    idleUnloadMs: 60 * 60_000,
    inactiveLimit: 2,
    busyLimit: 10,
    terminalWorkspaceIds: new Set(ids.filter((id) => id.startsWith('terminal'))),
  }

  // The terminal cap stops the third terminal; the chats go on to the overall cap.
  const kept = computeRetainedWorkspaceLayoutIds({ ...input, idleChatLimit: 6 })
  assert.deepEqual(kept.retainedWorkspaceIds, [
    'active',
    'chat-0',
    'terminal-1',
    'chat-2',
    'terminal-3',
    'chat-4',
    'chat-6',
  ])
  assert.deepEqual(
    kept.evicted.map((entry) => [entry.workspaceId, entry.reason]),
    [
      ['terminal-5', 'inactive-limit'],
      ['terminal-7', 'inactive-limit'],
      ['chat-8', 'inactive-limit'],
      ['terminal-9', 'inactive-limit'],
    ],
  )

  // A terminal counts against the overall cap as well.
  assert.deepEqual(computeRetainedWorkspaceLayoutIds({ ...input, idleChatLimit: 3 }).retainedWorkspaceIds, [
    'active',
    'chat-0',
    'terminal-1',
    'chat-2',
  ])

  // With no word on which layouts hold a terminal, every one is held to the terminal cap.
  assert.deepEqual(
    computeRetainedWorkspaceLayoutIds({ ...input, terminalWorkspaceIds: undefined, idleChatLimit: 6 })
      .retainedWorkspaceIds,
    ['active', 'chat-0', 'terminal-1'],
  )
})

test('a layer holds a terminal when an agent or a session in it is one', () => {
  const holding = layersHoldingTerminals({
    records: [
      { id: 'chat', agentRuntimeKinds: ['conversation'] },
      { id: 'terminal-agent', agentRuntimeKinds: ['conversation', 'terminal'] },
      { id: 'agents-unknown', agentRuntimeKinds: [] },
      { id: 'chat-with-shell', agentRuntimeKinds: ['conversation'] },
    ],
    terminalSessionLayerIds: ['chat-with-shell'],
  })
  assert.deepEqual([...holding].sort(), ['agents-unknown', 'chat-with-shell', 'terminal-agent'])
})
