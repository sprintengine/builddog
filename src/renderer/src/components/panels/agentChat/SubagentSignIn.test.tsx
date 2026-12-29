// A sub-agent whose CLI is not signed in has that CLI's sign-in in the chat
// that started it, under the row that says it failed, for the sub-agent and not for that chat.
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test, vi } from 'vitest'

import type { ChatSignInWays } from './useChatSignIn'

const asked = vi.hoisted(() => ({ ways: {} as ChatSignInWays, of: [] as { agentId: string; providerId?: string }[] }))
vi.mock('./useChatSignIn', () => ({
  useChatSignIn: (input: { agentId: string; providerId?: string }) => {
    asked.of.push(input)
    return asked.ways
  },
}))

import type { StudioSubagent } from './chatSubagents'
import type { TranscriptEntry, TranscriptToolEntry } from './conversationProjection'
import { AgentNoticeRows } from './agentNoticeRow'
import { subagentSignInPlaces, ChatSubagentsProvider } from './SubagentSignIn'
import { SubagentEndNotice } from './SubagentChatHost'
import { AssistantTurnBlock, type TimelineChrome } from './timelineRows'

const started = (id: string): TranscriptToolEntry => ({
  kind: 'tool',
  id: `call-${id}`,
  turnId: 'turn',
  name: 'mcp__builddog__subagent_start',
  status: 'done',
  input: { task: 'Review', cli: 'codex' },
  output: JSON.stringify({ ok: true, subagentId: id }),
})
const waiting = (id: string, over: Partial<StudioSubagent> = {}): StudioSubagent => ({
  id,
  name: 'Codex',
  cli: 'codex',
  providerId: 'codex-app-server',
  readOnly: false,
  status: 'failed',
  task: 'Review',
  startedAt: 1,
  endedAt: 2,
  error: '401 Unauthorized',
  failure: { kind: 'auth_expired', retryable: false },
  ...over,
})
const flow = {
  name: 'Codex',
  start: async () => ({ ok: false as const, message: 'not started' }),
  paste: async () => false,
  wait: async () => ({ ok: true as const }),
  cancel: async () => undefined,
}
const failed = (id: string, ...names: string[]): Extract<TranscriptEntry, { kind: 'user' }> =>
  ({
    kind: 'user',
    id,
    text: '',
    origin: {
      kind: 'studio',
      reason: 'agent-notice',
      notices: names.map((agentId) => ({ kind: 'failed', subagent: true, name: 'Codex', cli: 'codex', agentId })),
    },
  }) as Extract<TranscriptEntry, { kind: 'user' }>
/** The chat's entries as its transcript draws them, each step in a turn of its own. */
const chat = (subagents: StudioSubagent[], entries: (TranscriptToolEntry | ReturnType<typeof failed>)[]) => {
  asked.of = []
  return renderToStaticMarkup(
    <ChatSubagentsProvider
      value={{
        signInPlaces: subagentSignInPlaces(entries, subagents),
        workspaceId: 'ws',
        chatId: 'ws',
        chatHostId: undefined,
        cliRuntimes: {},
      }}
    >
      {entries.map((entry) => (
        <section key={entry.id}>
          {`[${entry.id}]`}
          {entry.kind === 'tool' ? (
            turn([entry])
          ) : (
            <AgentNoticeRows id={entry.id} notices={entry.origin!.notices!} at={0} />
          )}
        </section>
      ))}
    </ChatSubagentsProvider>,
  )
}
/** The entries that a button is drawn in. */
const placed = (html: string) =>
  html
    .split('<section>')
    .filter((section) => buttons(section).length > 0)
    .map((section) => /^\[([^\]]+)\]/u.exec(section)![1])
const turn = (tools: TranscriptToolEntry[]) => (
  <AssistantTurnBlock
    entry={
      {
        kind: 'assistant',
        id: 'a',
        turnId: 'turn',
        text: 'Waiting for it.',
        reasoning: '',
        tools: [],
        status: 'complete',
      } as unknown as Extract<TranscriptEntry, { kind: 'assistant' }>
    }
    tools={tools as Extract<TranscriptEntry, { kind: 'tool' }>[]}
    decisions={[]}
    chrome={{ assistantName: 'Claude Code', onRetry: () => undefined, retryDisabled: false } as TimelineChrome}
  />
)
const buttons = (html: string) => html.match(/Sign in to [^<]+<\/span><\/button>/gu) ?? []

test('two sub-agents that wait for one CLI show one button, though their steps are folded', () => {
  asked.ways = { flow }
  const html = chat([waiting('a'), waiting('b')], [started('b'), started('a')])
  expect(buttons(html)).toEqual(['Sign in to Codex</span></button>'])
  expect(placed(html)).toEqual(['call-a'])
  expect(asked.of.map((input) => [input.agentId, input.providerId])).toEqual([['a', 'codex-app-server']])
})

test('a thread on another machine is signed in there, apart from the ones here on the same CLI', () => {
  asked.ways = { flow }
  const elsewhere = { environmentId: 'env-box', chatId: 'chat-b', machine: 'build-box' }
  const html = chat([waiting('a'), waiting('b', { name: 'Fix tax', elsewhere })], [started('a'), started('b')])
  // This window reaches no build-box, so it says where to sign in; the one here has its button.
  expect(placed(html)).toEqual(['call-a'])
  expect(html).toContain('Fix tax needs you to sign in on build-box')
})

test('the button is under the newest row that says one failed, and not under the turn as well', () => {
  asked.ways = { flow }
  const both = [waiting('a'), waiting('b')]
  const steps = [started('a'), started('b')]
  expect(placed(chat(both, [...steps, failed('n1', 'a')]))).toEqual(['n1'])
  expect(placed(chat(both, [...steps, failed('n1', 'a'), failed('n2', 'b')]))).toEqual(['n2'])
  const html = chat(both, [...steps, failed('n1', 'a', 'b')])
  expect(buttons(html)).toHaveLength(1)
  expect(html.lastIndexOf('data-agent-notice=')).toBeLessThan(html.indexOf('Sign in to'))
  expect(asked.of.map((input) => input.agentId)).toEqual(['b'])
})

test('each CLI has its own place, and a row from before the latest task is not one', () => {
  asked.ways = { flow }
  const other = waiting('c', { cli: 'grok', providerId: 'grok-agent' })
  expect(placed(chat([waiting('a'), other], [started('a'), started('c'), failed('n1', 'a')]))).toEqual(['call-c', 'n1'])
  const again = { ...started('a'), id: 'again', name: 'mcp__builddog__subagent_resume' }
  expect(placed(chat([waiting('a')], [started('a'), failed('n1', 'a'), again]))).toEqual(['again'])
})

test('a sub-agent that failed for another reason, or works again, shows no button', () => {
  asked.ways = { flow }
  expect(buttons(chat([waiting('a', { failure: undefined })], [started('a')]))).toEqual([])
  expect(buttons(chat([], [started('a')]))).toEqual([])
})

test('a CLI with no sign-in of its own keeps its terminal, or its command in words', () => {
  asked.ways = { open: async () => ({ ok: true, finished: false }), name: 'Codex' }
  expect(buttons(chat([waiting('a')], [started('a')]))).toEqual(['Sign in to Codex</span></button>'])
  asked.ways = {}
  const html = chat([waiting('a')], [started('a')])
  expect(buttons(html)).toEqual([])
  expect(html).toContain('codex login')
})

test('its own view leaves a missing sign-in to the button in the chat', () => {
  const notice = (failure?: StudioSubagent['failure']) =>
    renderToStaticMarkup(<SubagentEndNotice error="401 Unauthorized" failure={failure} name="Codex" />)
  expect(notice({ kind: 'auth_expired', retryable: false })).toBe('')
  expect(notice()).not.toBe('')
})
