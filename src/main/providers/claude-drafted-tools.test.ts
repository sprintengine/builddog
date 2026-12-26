import { expect, test } from 'vitest'

import { projectConversation } from '../../../packages/conversation-timeline/src/conversationProjection'
import { toolPresentationInput } from '../../../packages/conversation-timeline/src/stepOutcome'
import { presentToolItem } from '../../../packages/conversation-protocol/src/public'
import { applyFileActivityEvent } from '../../shared/conversation/fileActivity'
import type { ConversationEvent } from '../../shared/conversation-runtime'
import { CLAUDE_AGENT_PROVIDER_ID, mapSdkMessage } from './claude-agent-provider'
import { draftedInput } from './claude-drafted-tools'

// Claude writes a long file or command for a minute before the CLI hands the
// call over. The chat shows the step from the moment its writing starts.

function chat() {
  const state = {
    sessionId: 'conv_1',
    workspaceId: 'workspace',
    agentId: 'agent',
    providerId: CLAUDE_AGENT_PROVIDER_ID,
    modelId: 'sonnet',
    providerSessionId: 'native' as string | null,
    turn: { turnId: 'turn_1' } as { turnId: string } | null,
    queryCostUsd: 0,
  }
  const events: ConversationEvent[] = []
  const send = (message: Record<string, unknown>) => {
    const added = mapSdkMessage(state, { session_id: 'native', parent_tool_use_id: null, ...message }).map(
      (event, index) =>
        ({
          ...event,
          id: `e${events.length + index}`,
          createdAt: (events.length + index + 1) * 1_000,
        }) as ConversationEvent,
    )
    events.push(...added)
    return added
  }
  const stream = (event: Record<string, unknown>, extra = {}) => send({ type: 'stream_event', event, ...extra })
  const steps = () =>
    projectConversation(events, []).entries.flatMap((entry) =>
      entry.kind === 'tool'
        ? [
            {
              title: presentToolItem(toolPresentationInput(entry)).title,
              status: entry.outputStatus ?? entry.status,
              startedAt: entry.startedAt,
            },
          ]
        : [],
    )
  return {
    state,
    events,
    stream,
    steps,
    start: (id: string) => stream({ type: 'message_start', message: { id, usage: {} } }),
    call: (id: string, name: string, extra = {}) =>
      stream(
        { type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id, name, input: {} } },
        extra,
      ),
    write: (partial_json: string) =>
      stream({ type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json } }),
    whole: (message: string, id: string, name: string, input: unknown) =>
      send({
        type: 'assistant',
        message: {
          id: message,
          model: 'claude-opus-5-5',
          role: 'assistant',
          content: [{ type: 'tool_use', id, name, input }],
        },
      }),
  }
}

test('a file shows as being written from its first word, and once more when its name is known', () => {
  const { start, call, write, whole, steps, events } = chat()
  start('msg_1')
  call('toolu_1', 'Write')
  expect(steps()).toMatchObject([{ title: 'Writing a file', status: 'running' }])
  expect(write('{"file_path": "/Users/dev/app/no')).toEqual([])
  write('tes.md", "content": "a')
  expect(steps()).toMatchObject([{ title: 'Writing notes.md', status: 'running' }])
  // The rest of the file adds nothing to say.
  expect(write(' long file'.repeat(500))).toEqual([])

  const input = { file_path: '/Users/dev/app/notes.md', content: 'a long file' }
  whole('msg_1', 'toolu_1', 'Write', input)
  expect(steps()).toHaveLength(1)
  expect(events.at(-1)!.payload).not.toHaveProperty('drafting')
  // Its time runs from when it was whole, not from when Claude began to write it.
  expect(steps()[0]!.startedAt).toBe(events.at(-1)!.createdAt)
})

test('a command being written says so, and does not read as running', () => {
  const { start, call, write, whole, steps } = chat()
  start('msg_1')
  call('toolu_1', 'Bash')
  write('{"command": "cat > notes.md <<EOF\\nfirst')
  expect(steps()).toMatchObject([{ title: 'Writing a command', status: 'running' }])
  whole('msg_1', 'toolu_1', 'Bash', { command: 'npm test' })
  expect(steps()[0]!.title).not.toBe('Writing a command')
})

test('a call that Claude never finished ends as stopped, and the next attempt has its own step', () => {
  for (const end of [{ type: 'message_stop' }, { type: 'message_start', message: { id: 'msg_2', usage: {} } }]) {
    const { start, call, write, stream, whole, steps } = chat()
    start('msg_1')
    call('toolu_1', 'Write')
    write('{"file_path": "/Users/dev/app/notes.md", "content": "a')
    stream(end)
    expect(steps()).toMatchObject([{ title: 'Didn’t finish notes.md', status: 'stopped' }])
    whole('msg_2', 'toolu_2', 'Write', { file_path: '/Users/dev/app/notes.md', content: 'a' })
    expect(steps()).toMatchObject([{ status: 'stopped' }, { title: 'Writing notes.md', status: 'running' }])
  }
})

test('a finished call is not stopped by the end of its message', () => {
  const { start, call, stream, whole } = chat()
  start('msg_1')
  call('toolu_1', 'Bash')
  whole('msg_1', 'toolu_1', 'Bash', { command: 'ls' })
  expect(stream({ type: 'message_stop' })).toEqual([])
})

test('agents, plans, questions, short calls and an agent’s own calls are not announced early', () => {
  const { start, call } = chat()
  start('msg_1')
  for (const name of ['Agent', 'Task', 'TaskCreate', 'TodoWrite', 'AskUserQuestion', 'ExitPlanMode', 'Read'])
    expect(call(`toolu_${name}`, name)).toEqual([])
  expect(call('toolu_agent', 'Write', { parent_tool_use_id: 'toolu_parent' })).toEqual([])
})

test('a call that ended with its turn says nothing afterwards', () => {
  const { state, start, call, stream } = chat()
  start('msg_1')
  call('toolu_1', 'Write')
  state.turn = null
  expect(stream({ type: 'message_stop' })).toEqual([])
})

test('a file that is still being written is not marked as touched', () => {
  const { start, call, write, whole, events } = chat()
  start('msg_1')
  call('toolu_1', 'Write')
  write('{"file_path": "/Users/dev/app/notes.md", ')
  for (const event of events) expect(applyFileActivityEvent([], event, '/Users/dev/app')).toBeNull()
  whole('msg_1', 'toolu_1', 'Write', { file_path: '/Users/dev/app/notes.md', content: 'a' })
  expect(applyFileActivityEvent([], events.at(-1)!, '/Users/dev/app')).toHaveLength(1)
})

test('the file or command is read from the start of the input only', () => {
  expect(draftedInput('{"file_path":"/a/\\"b\\".txt"')).toEqual({ file_path: '/a/"b".txt', path: '/a/"b".txt' })
  expect(draftedInput('{"notebook_path":"/a/b.ipynb",')).toMatchObject({ path: '/a/b.ipynb' })
  expect(draftedInput('{"replace_all":false,"file_path":"/a/b.txt"')).toMatchObject({ path: '/a/b.txt' })
  expect(draftedInput('{"command":"echo \\"hi\\" && ls"')).toEqual({ command: 'echo "hi" && ls' })
  expect(draftedInput('{"command":"echo one')).toBeNull()
  // What a file says is never taken for the call's own field.
  expect(draftedInput('{"content":"{\\"file_path\\":\\"/etc/x\\"}"')).toBeNull()
})
