// @vitest-environment jsdom
import { afterEach, expect, test, vi } from 'vitest'

import { ownChatKey, ownChatView } from '../../../../../shared/chat-views.test-helper'

// A quote handed to a workspace's chat from outside it (the diff viewer's
// "Add to chat"): the chat drawn here takes it in its composer; one that is
// not drawn has it set into its saved draft.

const fixtures = vi.hoisted(() => ({
  state: {
    workspaces: [] as unknown[],
    // A window's chats are views by key (`windowChatViews.ts`).
    chatViews: [] as unknown[],
    workspaceWindows: [] as { id: string; chats: string[]; activeChat: string | null }[],
    active: [] as string[],
    setActiveWorkspaceForWindow: (windowId: string, workspaceId: string) =>
      fixtures.state.active.push(`${windowId}:${workspaceId}`),
  },
  drafts: new Map<string, { text: string; skillIds: string[]; mentions: unknown[]; files: string[] }>(),
}))
vi.mock('../../../store/workspaceStore', () => ({ useWorkspaceStore: { getState: () => fixtures.state } }))
// A chat's draft is filed by its address; this computer's chats are at `env-here:<id>`.
vi.mock('./chatMemory', () => ({
  layerChatAddressOf: (workspaceId: string, pane: { connectionId: string; workspaceId: string } | null) =>
    pane
      ? `env-paired:${pane.workspaceId}`
      : (fixtures.state.workspaces as { id: string }[]).some((workspace) => workspace.id === workspaceId)
        ? `env-here:${workspaceId}`
        : null,
}))
vi.mock('./draftStore', () => ({
  MAX_DRAFT_CHARS: 200_000,
  composerDraftStore: () => ({
    getState: () => ({
      read: (chat: string, agentId: string) =>
        fixtures.drafts.get(`${chat}/${agentId}`) ?? { text: '', skillIds: [], mentions: [], files: [] },
      put: (chat: string, agentId: string, draft: { text: string }) =>
        fixtures.drafts.set(`${chat}/${agentId}`, draft as never),
    }),
  }),
}))

const { answerDiffToChat, deliverPageQuoteToWorkspaceChat, deliverQuoteToWorkspaceChat } =
  await import('./composerHandoff')
const { BROWSER_QUOTE_TURN, collectQuotes, quoteToken } = await import('../../../../../shared/chat-quotes')
const { registerMountedChatView } = await import('./mountedChatViews')

const QUOTE = '> `src/a.ts:L3`\n> ```ts\n> const a = 1\n> ```'

function chat(agents: Record<string, unknown>) {
  fixtures.state.workspaces = [{ id: 'ws', agents }]
  fixtures.state.chatViews = [ownChatView('ws'), ownChatView('other')]
}

const holding = (id: string, chat: string) => ({ id, chats: [ownChatKey(chat)], activeChat: ownChatKey(chat) })

afterEach(() => {
  fixtures.drafts.clear()
  fixtures.state.workspaceWindows = []
  fixtures.state.active = []
})

test('the chat drawn in this window takes the quote in its composer', () => {
  chat({ shell: { cli: 'claude-code' }, agent: { conversation: { providerId: 'claude', modelId: 'x' } } })
  const inserted: string[] = []
  const unregister = registerMountedChatView({
    workspaceId: 'ws',
    agentId: 'agent',
    isFocused: () => false,
    toggleModelPicker: () => undefined,
    insertQuote: (text) => inserted.push(text),
  })
  try {
    expect(deliverQuoteToWorkspaceChat('ws', QUOTE)).toBe('agent')
    expect(inserted).toEqual([QUOTE])
    expect(fixtures.drafts.size, 'not behind its back in the saved draft').toBe(0)
  } finally {
    unregister()
  }
})

test('a chat not drawn here has the quote set into its saved draft, after what is there', () => {
  chat({ agent: { conversation: { providerId: 'claude', modelId: 'x' } } })
  fixtures.drafts.set('env-here:ws/agent', { text: 'Look at this:', skillIds: [], mentions: [], files: [] })
  expect(deliverQuoteToWorkspaceChat('ws', QUOTE)).toBe('agent')
  expect(fixtures.drafts.get('env-here:ws/agent')?.text).toBe(`Look at this:\n\n${QUOTE}\n\n`)
})

test('a workspace with no chat, only terminals, takes nothing, so the next window is asked', () => {
  chat({ shell: { cli: 'claude-code' } })
  expect(deliverQuoteToWorkspaceChat('ws', QUOTE)).toBeNull()
  expect(deliverQuoteToWorkspaceChat('elsewhere', QUOTE)).toBeNull()
  expect(fixtures.drafts.size).toBe(0)
})

test("a window answers the diff window's hand-off only for a chat it holds, and acks once it is in the composer", () => {
  chat({ agent: { conversation: { providerId: 'claude', modelId: 'x' } } })
  const acks: string[] = []
  const request = { requestId: 'req-1', workspaceId: 'ws', text: QUOTE }
  // Another window holds this workspace: silent, so main asks that one.
  fixtures.state.workspaceWindows = [holding('win-a', 'other')]
  expect(answerDiffToChat(request, 'win-a', (id) => acks.push(id))).toBe(false)
  expect(acks).toEqual([])
  expect(fixtures.drafts.size).toBe(0)
  // This one holds it: the quote is set into the chat, the chat comes forward, and then the ack.
  fixtures.state.workspaceWindows = [holding('win-b', 'ws')]
  expect(answerDiffToChat(request, 'win-b', (id) => acks.push(id))).toBe(true)
  expect(fixtures.drafts.get('env-here:ws/agent')?.text).toContain('src/a.ts:L3')
  expect(fixtures.state.active).toEqual(['win-b:ws'])
  expect(acks).toEqual(['req-1'])
})

test('no ack for a workspace without a chat, so the diff window says nobody took it', () => {
  chat({ shell: { cli: 'claude-code' } })
  const acks: string[] = []
  expect(answerDiffToChat({ requestId: 'req-2', workspaceId: 'ws', text: QUOTE }, 'win', (id) => acks.push(id))).toBe(
    false,
  )
  expect(acks).toEqual([])
  expect(fixtures.state.active, 'and the window is not switched to it').toEqual([])
})

test('with several chats, the quote goes to the one with the keyboard, else one drawn, else the last active', () => {
  const conversation = { conversation: { providerId: 'claude', modelId: 'x' } }
  fixtures.state.workspaces = [{ id: 'ws', agents: { first: conversation, second: conversation, third: conversation } }]
  const inserted: string[] = []
  const view = (agentId: string, focused: boolean) =>
    registerMountedChatView({
      workspaceId: 'ws',
      agentId,
      isFocused: () => focused,
      toggleModelPicker: () => undefined,
      insertQuote: () => inserted.push(agentId),
    })
  // Nothing drawn: the one the workspace last worked with.
  fixtures.state.workspaces = [
    {
      id: 'ws',
      lastActiveAgentId: 'third',
      agents: { first: conversation, second: conversation, third: conversation },
    },
  ]
  expect(deliverQuoteToWorkspaceChat('ws', QUOTE)).toBe('third')
  // Drawn beats last active; the one with the keyboard beats drawn.
  const unregisterSecond = view('second', false)
  expect(deliverQuoteToWorkspaceChat('ws', QUOTE)).toBe('second')
  const unregisterFirst = view('first', true)
  try {
    expect(deliverQuoteToWorkspaceChat('ws', QUOTE)).toBe('first')
    expect(inserted).toEqual(['second', 'first'])
  } finally {
    unregisterFirst()
    unregisterSecond()
  }
})

test('a quote goes to the sub-agent drawn in its parent’s place, not to the parent hidden beneath it', async () => {
  const { openSubagentView, resetSubagentViews } = await import('./subagentViewStack')
  chat({
    parent: { conversation: { providerId: 'p', modelId: 'm' } },
    child: { conversation: { providerId: 'p', modelId: 'm' }, subagentOf: { agentId: 'parent', startedAt: 1 } },
  })
  openSubagentView('ws', 'parent', { kind: 'chat', agentId: 'child' })
  try {
    expect(deliverQuoteToWorkspaceChat('ws', QUOTE)).toBe('child')
    expect(fixtures.drafts.get('env-here:ws/child')?.text).toContain('src/a.ts:L3')
    expect(fixtures.drafts.has('ws/parent')).toBe(false)
  } finally {
    resetSubagentViews()
  }
})

test('a chat on a paired machine, which has no record here, takes the quote as a chat here does', async () => {
  const { publishRemoteChat } = await import('./remoteChatRegistry')
  chat({})
  const take = publishRemoteChat('ws', {
    agentId: 'far-chat',
    key: { connectionId: 'connection-1', workspaceId: 'far-workspace', agentId: 'far-chat' },
    machineName: 'mac-mini',
    hostChanges: true,
    transport: {} as never,
    binding: {} as never,
    subagents: [],
    subagentTransport: () => ({}) as never,
  })
  const inserted: string[] = []
  const unregister = registerMountedChatView({
    workspaceId: 'ws',
    agentId: 'far-chat',
    isFocused: () => false,
    toggleModelPicker: () => undefined,
    insertQuote: (text) => inserted.push(text),
  })
  try {
    expect(deliverQuoteToWorkspaceChat('ws', QUOTE)).toBe('far-chat')
    expect(inserted).toEqual([QUOTE])
  } finally {
    unregister()
    take()
  }
})

test('a diff of one chat’s own changes quotes into that chat, not the one last worked with', () => {
  chat({
    first: { conversation: { providerId: 'claude', modelId: 'x' } },
    second: { conversation: { providerId: 'claude', modelId: 'x' } },
  })
  fixtures.state.workspaces = [{ ...(fixtures.state.workspaces[0] as object), lastActiveAgentId: 'first' }]
  expect(deliverQuoteToWorkspaceChat('ws', QUOTE, 'second')).toBe('second')
  expect(fixtures.drafts.get('env-here:ws/second')?.text).toContain('const a = 1')
})

test("another machine's chat held by address (no record here) takes the diff window's hand-off", async () => {
  const { publishRemoteChat } = await import('./remoteChatRegistry')
  const layer = 'env-paired:rw1'
  fixtures.state.workspaces = []
  fixtures.state.chatViews = [
    { ...ownChatView('rw1'), key: layer, route: 'tailnet:pair-1', environmentId: 'env-paired' },
  ]
  fixtures.state.workspaceWindows = [{ id: 'win', chats: [layer], activeChat: layer }]
  // Its pane follows the chat on its machine's list.
  const unpublish = publishRemoteChat(layer, {
    agentId: 'agent-r',
    key: { connectionId: 'pair-1', workspaceId: 'rw1', agentId: 'agent-r' },
    machineName: 'mac-mini',
  } as never)
  const acks: string[] = []
  try {
    expect(
      answerDiffToChat({ requestId: 'req-3', workspaceId: layer, text: QUOTE }, 'win', (id) => acks.push(id)),
    ).toBe(true)
    expect(fixtures.drafts.get('env-paired:rw1/agent-r')?.text).toContain('src/a.ts:L3')
    expect(acks).toEqual(['req-3'])
  } finally {
    unpublish()
  }
})

// ── A quote from a page in the browser pane ──────────────────────────────

const PAGE_CITATION = {
  turnId: BROWSER_QUOTE_TURN,
  quote: 'Buy now',
  exact: 'Buy now',
  prefix: '',
  suffix: '',
  page: {
    url: 'http://localhost:5173/cart',
    title: 'Cart',
    element: { selector: '#buy', tag: 'button', attributes: 'id="buy"', html: '<button id="buy">Buy now</button>' },
  },
}

test('a page quote goes to the chat drawn here as a citation, with where its editor opens', () => {
  chat({ agent: { conversation: { providerId: 'claude', modelId: 'x' } } })
  const cited: unknown[] = []
  const unregister = registerMountedChatView({
    workspaceId: 'ws',
    agentId: 'agent',
    isFocused: () => false,
    toggleModelPicker: () => undefined,
    insertPageQuote: (citation, anchor) => cited.push({ citation, anchor }) > 0,
  })
  try {
    const anchor = { left: 1, right: 2, top: 3, bottom: 4 }
    expect(deliverPageQuoteToWorkspaceChat('ws', PAGE_CITATION, anchor)).toBe('agent')
    expect(cited).toEqual([{ citation: PAGE_CITATION, anchor }])
  } finally {
    unregister()
  }
})

test("a page quote for a chat not drawn here is set into its draft as a chip, numbered after the draft's own", () => {
  chat({ agent: { conversation: { providerId: 'claude', modelId: 'x' } } })
  const earlier = quoteToken({ ...PAGE_CITATION, n: 2, comment: '' })
  fixtures.drafts.set('env-here:ws/agent', { text: `See ${earlier}`, skillIds: [], mentions: [], files: [] })
  expect(deliverPageQuoteToWorkspaceChat('ws', PAGE_CITATION, null)).toBe('agent')
  const quotes = collectQuotes(fixtures.drafts.get('env-here:ws/agent')!.text)
  expect(quotes.map((each) => each.n)).toEqual([2, 3])
  expect(quotes[1]?.page).toEqual(PAGE_CITATION.page)
})

test('with no chat in the workspace a page quote is not taken, so the browser pane falls back', () => {
  chat({ shell: { cli: 'claude-code' } })
  expect(deliverPageQuoteToWorkspaceChat('ws', PAGE_CITATION, null)).toBeNull()
})

test('a page quote from a browser tab in a window of its own arrives as its token alone and is cited, not pasted', () => {
  chat({ agent: { conversation: { providerId: 'claude', modelId: 'x' } } })
  const cited: unknown[] = []
  const pasted: string[] = []
  const unregister = registerMountedChatView({
    workspaceId: 'ws',
    agentId: 'agent',
    isFocused: () => false,
    toggleModelPicker: () => undefined,
    insertQuote: (text) => pasted.push(text),
    insertPageQuote: (citation, anchor) => cited.push({ citation, anchor }) > 0,
  })
  try {
    expect(deliverQuoteToWorkspaceChat('ws', quoteToken({ ...PAGE_CITATION, n: 1, comment: '' }))).toBe('agent')
    expect(cited).toEqual([{ citation: PAGE_CITATION, anchor: null }])
    expect(pasted).toEqual([])
  } finally {
    unregister()
  }
})

test('a page quote for a chat no longer drawn is numbered after the quotes it had sent, not from the draft alone', () => {
  chat({ sent: { conversation: { providerId: 'claude', modelId: 'x' } } })
  // Quote 1 to 3 went out while the chat was drawn; its draft is empty now.
  const unregister = registerMountedChatView({
    workspaceId: 'ws',
    agentId: 'sent',
    isFocused: () => false,
    toggleModelPicker: () => undefined,
    quoteMemory: () => ({ nextNumber: 4, browserQuotes: true }),
  })
  unregister()
  expect(deliverPageQuoteToWorkspaceChat('ws', PAGE_CITATION, null)).toBe('sent')
  expect(collectQuotes(fixtures.drafts.get('env-here:ws/sent')!.text).map((each) => each.n)).toEqual([4])
})

test('a paired chat that is not drawn gets a page quote as words unless its machine is known to read the token', async () => {
  const { publishRemoteChat } = await import('./remoteChatRegistry')
  const publish = (agentId: string) =>
    publishRemoteChat('ws', {
      agentId,
      key: { connectionId: 'connection-1', workspaceId: 'far-workspace', agentId },
      machineName: 'mac-mini',
      hostChanges: true,
      transport: {} as never,
      binding: {} as never,
      subagents: [],
      subagentTransport: () => ({}) as never,
    })
  const drawnOnce = (agentId: string, browserQuotes: boolean) =>
    registerMountedChatView({
      workspaceId: 'ws',
      agentId,
      isFocused: () => false,
      toggleModelPicker: () => undefined,
      quoteMemory: () => ({ nextNumber: 1, browserQuotes }),
    })()
  for (const [agentId, drawn, chip] of [
    ['never-drawn', null, false],
    ['older', false, false],
    ['newer', true, true],
  ] as const) {
    chat({})
    const take = publish(agentId)
    try {
      if (drawn !== null) drawnOnce(agentId, drawn)
      expect(deliverPageQuoteToWorkspaceChat('ws', PAGE_CITATION, null)).toBe(agentId)
      const text = fixtures.drafts.get(`env-paired:far-workspace/${agentId}`)!.text
      expect(text.includes('builddog-quote:')).toBe(chip)
      if (!chip) expect(text).toContain('> From a web page:')
    } finally {
      take()
    }
  }
})

test('a page quote as words that would take a saved draft past its cap is refused, not cut', async () => {
  const { useToastStore } = await import('../../../store/toastStore')
  const { publishRemoteChat } = await import('./remoteChatRegistry')
  chat({})
  const take = publishRemoteChat('ws', {
    agentId: 'full',
    key: { connectionId: 'connection-1', workspaceId: 'far-workspace', agentId: 'full' },
    machineName: 'mac-mini',
    hostChanges: true,
    transport: {} as never,
    binding: {} as never,
    subagents: [],
    subagentTransport: () => ({}) as never,
  })
  try {
    const nearlyFull = 'x'.repeat(199_900)
    fixtures.drafts.set('env-paired:far-workspace/full', { text: nearlyFull, skillIds: [], mentions: [], files: [] })
    useToastStore.setState({ toasts: [] })
    expect(deliverPageQuoteToWorkspaceChat('ws', PAGE_CITATION, null)).toBe(false)
    expect(fixtures.drafts.get('env-paired:far-workspace/full')!.text).toBe(nearlyFull)
    expect(useToastStore.getState().toasts.at(-1)?.title).toBe('Selection too long to quote')
  } finally {
    take()
  }
})

test('a chat with no room for a page quote says so to the window that it came from, and is not brought forward', () => {
  chat({ agent: { conversation: { providerId: 'claude', modelId: 'x' } } })
  const unregister = registerMountedChatView({
    workspaceId: 'ws',
    agentId: 'agent',
    isFocused: () => false,
    toggleModelPicker: () => undefined,
    insertPageQuote: () => false,
  })
  try {
    const acks: unknown[] = []
    const text = quoteToken({ ...PAGE_CITATION, n: 1, comment: 'Too small' })
    expect(deliverQuoteToWorkspaceChat('ws', text)).toBe(false)
    answerDiffToChat({ requestId: 'req-4', workspaceId: 'ws', text }, 'win', (...ack) => acks.push(ack))
    expect(acks).toEqual([['req-4', true]])
    expect(fixtures.state.active).toEqual([])
  } finally {
    unregister()
  }
})
