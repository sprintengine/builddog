import { expect, test } from 'vitest'

import type { ConversationEvent } from '../../shared/conversation-runtime'
import { CLAUDE_AGENT_PROVIDER_ID, createClaudeAgentProvider } from './claude-agent-provider'

// A message steered in while the turn waits on a long shell command. The
// frames are the ones Claude Code 2.1.354 sent for `sleep 40`, cut down to the
// fields that are read: the command is reported three seconds after its call.

const TURN = {
  sessionId: 'conv_1',
  workspaceId: 'ws-1',
  agentId: 'agent-1',
  providerId: CLAUDE_AGENT_PROVIDER_ID,
  modelId: 'sonnet',
  workspaceRoot: '/Users/dev/app',
  turnId: 'turn_1',
  requestId: 'approval_1',
  message: 'Run the build',
}

const call = (id: string, parent: string | null = null) => ({
  type: 'assistant',
  parent_tool_use_id: parent,
  uuid: `entry_${id}`,
  message: { content: [{ type: 'tool_use', id, name: 'Bash', input: { command: 'sleep 40' } }] },
})
const reported = (id: string, over: object = {}) => ({
  type: 'system',
  subtype: 'task_started',
  task_id: `task_${id}`,
  run_id: '0mxz16i4x-0585cc94',
  tool_use_id: id,
  description: 'Run the build',
  is_backgrounded: false,
  task_type: 'local_bash',
  ...over,
})
const returned = (id: string) => ({
  type: 'user',
  parent_tool_use_id: null,
  uuid: `result_${id}`,
  message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] },
})

async function chat() {
  const log: string[] = []
  const pending: Record<string, unknown>[] = []
  let wake = (): void => undefined
  const adapter = createClaudeAgentProvider({
    loadQuery: (async () => (params: { prompt: AsyncIterable<{ message: { content: unknown } }> }) => {
      void (async () => {
        for await (const { message } of params.prompt) log.push(`message ${JSON.stringify(message.content)}`)
      })()
      return {
        async *[Symbol.asyncIterator]() {
          for (;;) {
            if (!pending.length) await new Promise<void>((resolve) => (wake = resolve))
            while (pending.length) yield pending.shift()!
          }
        },
        interrupt: async () => undefined,
        setPermissionMode: async () => undefined,
        backgroundTasks: async (id: string) => {
          log.push(`background ${id}`)
          return true
        },
      }
    }) as never,
    resolveExecutable: async () => '/fake/bin/claude',
    buildEnv: () => ({ PATH: '/usr/bin' }),
  })
  await adapter.startSession(TURN)
  const events: ConversationEvent[] = []
  const done = (async () => {
    for await (const event of (await adapter.sendTurn(TURN)) as AsyncIterable<ConversationEvent>) events.push(event)
  })()
  const settle = () => new Promise((resolve) => setTimeout(resolve, 10))
  const emit = async (...messages: Record<string, unknown>[]) => {
    pending.push(...messages)
    wake()
    await settle()
  }
  await settle()
  const steer = async () => {
    expect((await adapter.steer({ ...TURN, message: 'Skip the docs' })).ok).toBe(true)
    await settle()
  }
  const end = async () => {
    await adapter.disposeAll()
    await done
  }
  return { log, emit, steer, end }
}

test('a steer moves the command that the turn waits on, once the message is with the child', async () => {
  const { log, emit, steer, end } = await chat()
  await emit(call('toolu_1'), reported('toolu_1'))
  expect(log).toHaveLength(1)
  await steer()
  expect(log.slice(1)).toEqual([expect.stringContaining('Skip the docs'), 'background toolu_1'])
  await steer()
  expect(log.filter((line) => line.startsWith('background'))).toHaveLength(1)
  await end()
})

test('a command reported after the steer is moved then, and one after the message was read is not', async () => {
  const { log, emit, steer, end } = await chat()
  const moved = () => log.filter((line) => line.startsWith('background'))
  await emit(call('toolu_1'))
  await steer()
  expect(moved()).toEqual([])
  await emit(reported('toolu_1'))
  expect(moved()).toEqual(['background toolu_1'])
  await emit(returned('toolu_1'), call('toolu_2'), reported('toolu_2'))
  expect(moved()).toEqual(['background toolu_1'])
  await end()
})

test("an agent's own command and one already in the background are left where they are", async () => {
  const { log, emit, steer, end } = await chat()
  await emit(call('toolu_1'), reported('toolu_1', { is_backgrounded: true }))
  await emit(call('toolu_agents', 'toolu_agent'), reported('toolu_agents'))
  await steer()
  expect(log.filter((line) => line.startsWith('background'))).toEqual([])
  await end()
})
