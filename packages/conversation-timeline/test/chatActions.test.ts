import { expect, test } from 'vitest'
import {
  CHAT_ACTIONS,
  chatActionCommands,
  chatActionMatches,
  chatActionMessages,
  chatActionsOffered,
  chatCompacts,
  commandIntoDraft,
  contextUsedPercent,
} from '../src/chatActions.js'
import type { TranscriptEntry } from '../src/conversationProjection.js'

// The capabilities each runtime's server declares today (the Claude Agent SDK
// provider, the Codex app-server provider, an ACP agent), as far as the
// actions read them.
const CLAUDE = { handoff: true, fork: true, rewind: true, sideQuestion: true }
const CODEX = { fork: true }
const ACP = { fork: true }

test('a Claude Code chat offers every action the app has', () => {
  expect(chatActionsOffered({ cli: 'claude-code', capabilities: CLAUDE, operate: true })).toEqual([...CHAT_ACTIONS])
})

test('a Codex chat compacts and forks; the app has no rewind, hand-off or side question for it', () => {
  expect(chatActionsOffered({ cli: 'codex', capabilities: CODEX, operate: true })).toEqual([
    'compact',
    'fork',
    'terminal',
  ])
})

test('an ACP agent offers only what it declared, and no compaction', () => {
  expect(chatActionsOffered({ cli: 'opencode', capabilities: ACP, operate: true })).toEqual(['fork', 'terminal'])
})

test('nothing is offered to a view that cannot drive the chat, or for a sub-agent', () => {
  expect(chatActionsOffered({ cli: 'claude-code', capabilities: CLAUDE, operate: false })).toEqual([])
  expect(chatActionsOffered({ cli: 'claude-code', capabilities: CLAUDE, operate: true, subagent: true })).toEqual([])
})

test('a client that cannot carry an action leaves it out', () => {
  expect(
    chatActionsOffered({
      cli: 'claude-code',
      capabilities: CLAUDE,
      operate: true,
      carries: { terminal: false, sideQuestion: false, fork: false },
    }),
  ).toEqual(['compact', 'handoff', 'rewind'])
})

test('no capabilities said yet: only what the CLI alone decides', () => {
  expect(chatActionsOffered({ cli: 'claude-code', capabilities: null, operate: true })).toEqual(['compact', 'terminal'])
  expect(chatActionsOffered({ cli: null, capabilities: null, operate: true, carries: { terminal: false } })).toEqual([])
})

test('compaction is for Claude Code and Codex only', () => {
  expect(chatCompacts('claude-code')).toBe(true)
  expect(chatCompacts('codex')).toBe(true)
  expect(chatCompacts('cursor')).toBe(false)
  expect(chatCompacts(null)).toBe(false)
})

const user = (id: string, seq: number | undefined, extra: Partial<Extract<TranscriptEntry, { kind: 'user' }>> = {}) =>
  ({ kind: 'user', id, text: `message ${id}`, ...(seq === undefined ? {} : { seq }), ...extra }) as TranscriptEntry
const reply = (turnId: string): TranscriptEntry => ({
  kind: 'assistant',
  turnId,
  text: 'done',
  reasoning: '',
  status: 'complete',
})

test('the pages list the person’s messages newest first, leaving out the app’s own and unsent ones', () => {
  const entries = [
    user('a', 1, { createdAt: 1000 }),
    reply('t1'),
    user('notice', 3, { origin: { kind: 'studio', reason: 'agent-notice' } as never }),
    user('b', 5),
    reply('t2'),
    user('pending', undefined),
  ]
  expect(chatActionMessages(entries).map((message) => [message.id, message.seq])).toEqual([
    ['b', 5],
    ['a', 1],
  ])
  expect(chatActionMessages(entries)[1].createdAt).toBe(1000)
})

test('the pages hold at most the limit, the newest', () => {
  const entries = Array.from({ length: 80 }, (_, index) => user(String(index), index + 1))
  const listed = chatActionMessages(entries, 50)
  expect(listed).toHaveLength(50)
  expect(listed[0].id).toBe('79')
})

test('the context percentage needs a reading and a window', () => {
  expect(contextUsedPercent(68_000, 100_000)).toBe(68)
  expect(contextUsedPercent(120, 100)).toBe(100)
  expect(contextUsedPercent(null, 100)).toBeNull()
  expect(contextUsedPercent(10, 0)).toBeNull()
})

const LISTED = [
  { name: 'usage', description: 'Show plan usage', source: 'cli' },
  { name: 'compact', source: 'cli' },
  { name: 'deploy', description: 'Ship the site', source: 'custom' },
  { name: 'ship', source: 'skill' },
  { name: 'model', source: 'app' },
  { name: 'Usage', source: 'custom' },
  { name: 'context', source: 'cli' },
]

test("the card lists the agent's own and custom commands by name, without skills or the app's own", () => {
  const names = (offered: Parameters<typeof chatActionCommands>[1]) =>
    chatActionCommands(LISTED, offered).map((command) => command.name)
  // Compact is an action above, so its command is not listed again.
  expect(names(['compact', 'fork'])).toEqual(['context', 'deploy', 'usage'])
  // An agent the app does not compact keeps its own `/compact`.
  expect(names(['fork'])).toEqual(['compact', 'context', 'deploy', 'usage'])
  // A chat with no actions (read-only, a sub-agent's) has no commands either.
  expect(names([])).toEqual([])
})

test('a search reads names and descriptions, with or without the slash', () => {
  expect(chatActionMatches('', 'usage')).toBe(true)
  expect(chatActionMatches('/USA', 'usage')).toBe(true)
  expect(chatActionMatches('site', 'deploy', 'Ship the site')).toBe(true)
  expect(chatActionMatches('site', 'usage', 'Show plan usage')).toBe(false)
})

test('a picked command opens the draft, with what was typed after it', () => {
  expect(commandIntoDraft('', { name: 'usage' })).toEqual({ draft: '/usage ', caret: 7 })
  expect(commandIntoDraft('  the login page', { name: 'review' })).toEqual({
    draft: '/review the login page',
    caret: 8,
  })
  // Only the first command of a message runs, so a picked one replaces it.
  expect(commandIntoDraft('/usage now', { name: 'context' }).draft).toBe('/context now')
  expect(commandIntoDraft('a/b', { name: 'context' }).draft).toBe('/context a/b')
  expect(commandIntoDraft('/Users/dev/notes.md is stale', { name: 'context' }).draft).toBe(
    '/context /Users/dev/notes.md is stale',
  )
})
