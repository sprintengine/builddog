import assert from 'node:assert/strict'
import { test } from 'vitest'

import type { ConversationSessionSummary } from '../../../../shared/conversation-runtime'
import type { TerminalSessionSnapshot } from '../../../../shared/ipc/terminal'
import { chatsWaitingOnYou, nextWaitingChat } from './nextWaitingChat'
import type { RemoteConversation, RemoteSessionRow } from './otherMachines/remoteSessionsModel'
import { chatsWantingYou, NO_CHATS_WANTING, railChats } from './sidebar/railChats'
import type { Workspace } from '../../../../shared/workspace'

const terminal = (workspaceId: string, extra: Partial<TerminalSessionSnapshot>): TerminalSessionSnapshot =>
  ({
    sessionId: `t-${workspaceId}`,
    kind: 'agent',
    workspaceId,
    processAlive: true,
    activity: { kind: 'idle', since: 1 },
    ...extra,
  }) as TerminalSessionSnapshot

const chat = (workspaceId: string, extra: Partial<ConversationSessionSummary>): ConversationSessionSummary => ({
  sessionId: `c-${workspaceId}`,
  workspaceId,
  agentId: 'agent-1',
  providerId: 'claude-agent',
  modelId: 'default',
  status: 'ready',
  createdAt: 1,
  updatedAt: 1,
  ...extra,
})

/** Chats on this computer, in the sidebar's order. */
const here = (...ids: string[]) =>
  railChats(
    ids.map((id) => ({ id }) as Workspace),
    [],
    NOW,
  )
/** A chat on another machine, with one agent as its machine lists it. */
const there = (chatId: string, agent: Partial<RemoteSessionRow>, chat: Partial<RemoteConversation> = {}) =>
  railChats(
    [],
    [
      {
        key: `env-1:${chatId}`,
        route: 'wsl:Ubuntu',
        workspaceId: chatId,
        layerId: null,
        snoozedUntil: null,
        lastKnown: null,
        activity: agent.activity ?? 'idle',
        failed: agent.phase === 'failed',
        agents: [{ activity: 'idle', since: null, lastTurnEndedAt: null, ...agent }],
        ...chat,
      } as RemoteConversation,
    ],
    NOW,
  )
const visiting = (input: Parameters<typeof chatsWaitingOnYou>[0]) => chatsWaitingOnYou(input).map((each) => each.key)
const NOTHING_HERE = {
  activityByWorkspaceId: {},
  threadsHere: new Set<string>(),
  terminalSessions: [],
  conversationSessions: [],
}
const NOW = 1_000_000

test('blocked chats come first, then failed ones, each longest-waiting first', () => {
  const waiting = visiting({
    // The sidebar's order, which only breaks ties.
    chats: here(...['busy', 'failed-early', 'asked-late', 'idle', 'asked-early', 'failed-late']),
    activityByWorkspaceId: {
      busy: 'working',
      'failed-early': 'failed',
      'asked-late': 'needs-input',
      idle: 'idle',
      'asked-early': 'needs-input',
      'failed-late': 'failed',
    },
    threadsHere: new Set(),
    terminalSessions: [
      terminal('asked-late', { agentState: { phase: 'awaiting_input', since: 500, source: 'hook' } }),
      terminal('failed-early', { activity: { kind: 'failed', at: 100, exitCode: 1 } }),
    ],
    conversationSessions: [
      chat('asked-early', { status: 'awaiting_approval', updatedAt: 200 }),
      chat('failed-late', { status: 'failed', lastTurnEndedAt: 900, updatedAt: 950 }),
    ],
  })
  assert.deepEqual(waiting, ['asked-early', 'asked-late', 'failed-early', 'failed-late'])
})

test("a thread that another machine's project runs here waits only while it is blocked", () => {
  const waiting = visiting({
    ...NOTHING_HERE,
    chats: here('asked', 'failed', 'own-failed'),
    activityByWorkspaceId: { asked: 'needs-input', failed: 'failed', 'own-failed': 'failed' },
    threadsHere: new Set(['asked', 'failed']),
  })
  assert.deepEqual(waiting, ['asked', 'own-failed'])
})

test('a wait with no time on it sorts after the timed ones, in sidebar order', () => {
  const waiting = visiting({
    chats: here(...['b', 'a', 'timed']),
    activityByWorkspaceId: { a: 'needs-input', b: 'needs-input', timed: 'needs-input' },
    threadsHere: new Set(),
    terminalSessions: [terminal('timed', { agentState: { phase: 'awaiting_input', since: 5, source: 'hook' } })],
    conversationSessions: [],
  })
  assert.deepEqual(waiting, ['timed', 'b', 'a'])
})

test("another machine's chats take their turn among this computer's, by how long each has waited", () => {
  const waiting = visiting({
    chats: [
      ...here('asked-late'),
      ...there('failed', { phase: 'failed', lastTurnEndedAt: 50 }),
      ...there('asked-early', { activity: 'needs-input', since: 100 }),
      ...there('idle', {}),
      ...there('busy', { activity: 'working', since: 10 }),
    ],
    activityByWorkspaceId: { 'asked-late': 'needs-input' },
    threadsHere: new Set(),
    terminalSessions: [],
    conversationSessions: [chat('asked-late', { status: 'awaiting_approval', waitingSince: 300 })],
  })
  assert.deepEqual(waiting, ['env-1:asked-early', 'asked-late', 'env-1:failed'])
})

test("with no chat on this computer, another machine's waiting chats are all there is to visit", () => {
  const chats = [
    ...there('second', { activity: 'needs-input', since: 200 }, { layerId: 'layer-second' }),
    ...there('first', { activity: 'needs-input', since: 100 }),
  ]
  const waiting = chatsWaitingOnYou({ chats, ...NOTHING_HERE })
  assert.equal(nextWaitingChat(waiting, null)?.key, 'env-1:first')
  assert.equal(nextWaitingChat(waiting, 'layer-second')?.key, 'env-1:first', 'on from the one on screen')
})

test('a chat that is asleep, or whose machine cannot be reached, is not one to go to', () => {
  const asked = { activity: 'needs-input', since: 100 } as const
  const waiting = visiting({
    chats: [
      ...there('asleep', asked, { snoozedUntil: NOW + 1 }),
      ...there('offline', { phase: 'failed' }, { lastKnown: { reason: 'not-answering', since: null } }),
      ...there('stopped', { phase: 'failed' }, { lastKnown: { reason: 'not-connected', since: null } }),
    ],
    ...NOTHING_HERE,
  })
  assert.deepEqual(waiting, ['env-1:stopped'], 'opening a chat starts a machine that is only not running')
})

test('one press after another visits each waiting chat and wraps round', () => {
  const waiting = here('a', 'b', 'c')
  const next = (onScreen: string | null) => nextWaitingChat(waiting, onScreen)?.key
  assert.equal(next(null), 'a', 'from New chat or a door: the longest-waiting')
  assert.equal(next('elsewhere'), 'a', 'from a chat that is not waiting: the same')
  assert.equal(next('a'), 'b')
  assert.equal(next('b'), 'c')
  assert.equal(next('c'), 'a')
})

test('nothing to go to: none waiting, or only the chat on screen', () => {
  assert.equal(nextWaitingChat([], null), null)
  assert.equal(nextWaitingChat([], 'a'), null)
  assert.equal(nextWaitingChat(here('a'), 'a'), null)
  assert.equal(nextWaitingChat(here('a'), 'b')?.key, 'a')
})

test('a chat waits from when it was asked, not from a later model or permission change', () => {
  const waiting = visiting({
    chats: here(...['changed-later', 'asked-later']),
    activityByWorkspaceId: { 'changed-later': 'needs-input', 'asked-later': 'needs-input' },
    threadsHere: new Set(),
    terminalSessions: [],
    conversationSessions: [
      // Asked first, then its permission preset was changed: `updatedAt` moved.
      chat('changed-later', { status: 'awaiting_approval', waitingSince: 100, updatedAt: 900 }),
      chat('asked-later', { status: 'awaiting_approval', waitingSince: 300, updatedAt: 300 }),
    ],
  })
  assert.deepEqual(waiting, ['changed-later', 'asked-later'])
})

test("a project's thread on another machine is counted and visited while it is blocked, and its end is the project's to say", () => {
  const seen = (agent: Partial<RemoteSessionRow>, more: Partial<RemoteConversation> = {}) => {
    const chats = there('tax', agent, more)
    return { counted: chatsWantingYou(chats, null, NOW), visited: visiting({ chats, ...NOTHING_HERE }).length }
  }
  const asks = { activity: 'needs-input', since: 5 } as const
  const failed = { phase: 'failed', lastTurnEndedAt: 5 } as const
  const thread = { threadElsewhere: true }
  assert.deepEqual(seen(asks, thread), { counted: { ...NO_CHATS_WANTING, needsInput: 1 }, visited: 1 })
  assert.deepEqual(seen(failed, thread), { counted: NO_CHATS_WANTING, visited: 0 })
  assert.deepEqual(seen(failed), { counted: { ...NO_CHATS_WANTING, failed: 1 }, visited: 1 }, 'an ordinary chat')
})
