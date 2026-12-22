// A sub-agent whose CLI is not signed in has that CLI's sign-in under its row
// in the chat that started it, for the sub-agent and not for that chat.
import type { ReactNode } from 'react'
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
import { TranscriptSubagentsProvider } from './SubagentSignIn'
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
const chat = (subagents: StudioSubagent[], children: ReactNode) => {
  asked.of = []
  return renderToStaticMarkup(
    <TranscriptSubagentsProvider
      types={undefined as never}
      chat={{ subagents, workspaceId: 'ws', chatId: 'ws', chatHostId: undefined, cliRuntimes: {} }}
    >
      {children}
    </TranscriptSubagentsProvider>,
  )
}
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
const buttons = (html: string) => html.match(/Sign in to [^<]+<\/button>/gu) ?? []

test('two sub-agents that wait for one CLI show one button, though their steps are folded', () => {
  asked.ways = { flow }
  const html = chat([waiting('a'), waiting('b')], turn([started('a'), started('b')]))
  expect(buttons(html)).toEqual(['Sign in to Codex</button>'])
  expect(asked.of.map((input) => [input.agentId, input.providerId])).toEqual([['a', 'codex-app-server']])
})

test('a sub-agent that failed for another reason, or works again, shows no button', () => {
  asked.ways = { flow }
  expect(buttons(chat([waiting('a', { failure: undefined })], turn([started('a')])))).toEqual([])
  expect(buttons(chat([], turn([started('a')])))).toEqual([])
})

test('a CLI with no sign-in of its own keeps its terminal, or its command in words', () => {
  asked.ways = { open: async () => ({ ok: true, finished: false }), name: 'Codex' }
  expect(buttons(chat([waiting('a')], turn([started('a')])))).toEqual(['Sign in to Codex</button>'])
  asked.ways = {}
  const html = chat([waiting('a')], turn([started('a')]))
  expect(buttons(html)).toEqual([])
  expect(html).toContain('codex login')
})

test('its own view leaves a missing sign-in to the button in the chat', () => {
  const notice = (failure?: StudioSubagent['failure']) =>
    renderToStaticMarkup(<SubagentEndNotice error="401 Unauthorized" failure={failure} name="Codex" />)
  expect(notice({ kind: 'auth_expired', retryable: false })).toBe('')
  expect(notice()).not.toBe('')
})
