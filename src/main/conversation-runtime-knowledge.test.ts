import { testChatDatabase } from '../../tests/studio-database'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, test } from 'vitest'

import { ConversationRuntime } from './conversation-runtime'
import type { ConversationProviderAdapter, MockAdapterSessionInput } from './providers/conversation-provider-adapter'
import type { ConversationEvent, ConversationEventType } from '../shared/conversation-runtime'
import type { ChatKnowledgeBase } from '../server/agent-setup/knowledge-bases'

// Every chat that starts is given its project's knowledge base by the runtime,
// whichever client started it: the line and folder go to the provider, its MCP
// server starts with the chat, and what cannot be had is said in the chat
// rather than failing it.

const runtimes = new Set<ConversationRuntime>()
const roots = new Set<string>()

afterEach(async () => {
  await Promise.all(Array.from(runtimes, (runtime) => runtime.shutdown().catch(() => undefined)))
  runtimes.clear()
  await Promise.all(Array.from(roots, (root) => rm(root, { recursive: true, force: true })))
  roots.clear()
})

function event(
  input: Pick<MockAdapterSessionInput, 'sessionId' | 'workspaceId' | 'agentId' | 'providerId' | 'modelId'>,
  type: ConversationEventType,
  payload?: Record<string, unknown>,
): ConversationEvent {
  return {
    id: '',
    sessionId: input.sessionId,
    workspaceId: input.workspaceId,
    agentId: input.agentId,
    providerId: input.providerId,
    modelId: input.modelId,
    type,
    createdAt: 0,
    ...(payload ? { payload } : {}),
  }
}

async function start(
  knowledge: ChatKnowledgeBase | null | Error,
  options: {
    acceptsMcpServers?: boolean
    steps?: Array<Record<string, unknown>>
    agentContext?: (workspaceRoot: string) => Promise<readonly string[]>
  } = {},
) {
  const workspaceRoot = await mkdtemp(join(tmpdir(), 'sprintengine-knowledge-'))
  roots.add(workspaceRoot)
  const starts: MockAdapterSessionInput[] = []
  const asked: Array<{ workspaceId: string; workspaceRoot: string }> = []
  const adapter: ConversationProviderAdapter = {
    id: 'agent-cli',
    displayName: 'Agent CLI',
    sessions: 'stateful',
    acceptsMcpServers: options.acceptsMcpServers ?? true,
    listModels: () => ['model'],
    startSession: (input) => {
      starts.push(input)
      return [event(input, 'session_started'), event(input, 'session_ready')]
    },
    async *sendTurn(input) {
      yield event(input, 'turn_started', { turnId: input.turnId })
      for (const [index, step] of (options.steps ?? []).entries())
        yield event(input, 'tool_started', { turnId: input.turnId, toolUseId: `step-${index}`, ...step })
      yield event(input, 'turn_completed', { turnId: input.turnId })
    },
    resolveApproval: () => [],
    interrupt: () => [],
    stopSession: () => [],
  }
  const runtime = new ConversationRuntime({
    database: testChatDatabase(),
    adapters: [adapter],
    getProviderById: () => undefined,
    secretStore: { getStatus: async () => ({ ok: false, message: 'unused' }) },
    knowledgeBaseFor: async (chat) => {
      asked.push(chat)
      if (knowledge instanceof Error) throw knowledge
      return knowledge
    },
    agentContextFor: options.agentContext ?? (async () => []),
  })
  runtimes.add(runtime)
  const events: ConversationEvent[] = []
  runtime.onEvent((next) => events.push(next))
  const started = await runtime.startSession({
    workspaceRoot,
    workspaceId: 'workspace',
    agentId: 'agent',
    providerId: 'agent-cli',
    modelId: 'model',
  })
  const notices = () =>
    events.filter((next) => next.type === 'session_updated' && typeof next.payload?.notice === 'string')
  return { runtime, started, starts, asked, notices, workspaceRoot, events }
}

test('a chat is started with its knowledge base’s line and folder, asked by its workspace', async () => {
  const chat = await start({
    instruction: 'A knowledge base is configured at /Users/dev/notes.',
    folder: '/Users/dev/notes',
  })
  expect(chat.started.ok).toBe(true)
  expect(chat.asked).toEqual([{ workspaceId: 'workspace', agentId: 'agent', workspaceRoot: chat.workspaceRoot }])
  expect(chat.starts[0]?.knowledgeBase).toEqual({
    instruction: 'A knowledge base is configured at /Users/dev/notes.',
    folder: '/Users/dev/notes',
  })
  expect(chat.notices()).toEqual([])
})

test('the extensions’ agent context follows the knowledge base’s line, and stands alone without one', async () => {
  const section = '## Design\n\nA design system is attached.'
  const asked: string[] = []
  const withBase = await start(
    { instruction: 'A knowledge base is configured at /Users/dev/notes.', folder: '/Users/dev/notes' },
    { agentContext: async (root) => (asked.push(root), [section]) },
  )
  expect(asked).toEqual([withBase.workspaceRoot])
  expect(withBase.starts[0]?.knowledgeBase).toEqual({
    instruction: `A knowledge base is configured at /Users/dev/notes.\n\n${section}`,
    folder: '/Users/dev/notes',
  })
  const alone = await start(null, { agentContext: async () => [section] })
  expect(alone.starts[0]?.knowledgeBase).toEqual({ instruction: section })
  const neither = await start(null)
  expect(neither.starts[0]?.knowledgeBase).toBeUndefined()
})

test('a knowledge base’s MCP server starts with the chat', async () => {
  const chat = await start({
    instruction: 'A knowledge base is available through the docs-search MCP server.',
    mcpServer: { id: 'docs-search', name: 'docs-search', transport: 'stdio', command: 'docs-mcp' },
  })
  expect(chat.starts[0]?.mcpServers?.map((server) => server.id)).toEqual(['docs-search'])
  expect(chat.starts[0]?.knowledgeBase?.instruction).toMatch(/docs-search MCP server/)
})

test('a provider that takes no MCP servers starts without the knowledge base, and the chat says why', async () => {
  const chat = await start(
    {
      instruction: 'A knowledge base is available through the docs-search MCP server.',
      mcpServer: { id: 'docs-search', name: 'docs-search', transport: 'stdio', command: 'docs-mcp' },
    },
    { acceptsMcpServers: false },
  )
  expect(chat.started.ok).toBe(true)
  expect(chat.starts[0]?.knowledgeBase).toBeUndefined()
  expect(chat.starts[0]?.mcpServers).toBeUndefined()
  expect(String(chat.notices()[0]?.payload?.notice)).toMatch(/Agent CLI chat can't run MCP servers/)
})

test('a knowledge base that is not on this machine is said in the chat, and the chat starts', async () => {
  const chat = await start({ notice: "The knowledge base at /Users/dev/notes isn't on this machine." })
  expect(chat.started.ok).toBe(true)
  expect(chat.starts[0]?.knowledgeBase).toBeUndefined()
  expect(String(chat.notices()[0]?.payload?.notice)).toMatch(/isn't on this machine/)
})

test('a notice is said once to a chat, however often it starts again', async () => {
  const chat = await start({ notice: "The knowledge base at /Users/dev/notes isn't on this machine." })
  expect(chat.started.ok).toBe(true)
  const runtime = [...runtimes].at(-1)!
  if (chat.started.ok) await runtime.stopSession({ sessionId: chat.started.session.sessionId })
  const again = await runtime.startSession({
    workspaceRoot: chat.workspaceRoot,
    workspaceId: 'workspace',
    agentId: 'agent',
    providerId: 'agent-cli',
    modelId: 'model',
  })
  expect(again.ok).toBe(true)
  expect(chat.starts).toHaveLength(2)
  expect(chat.notices()).toHaveLength(1)
})

test('a knowledge base that cannot be read never fails the start', async () => {
  const chat = await start(new Error('settings unreadable'))
  expect(chat.started.ok).toBe(true)
  expect(chat.starts[0]?.knowledgeBase).toBeUndefined()
})

test('a step that reads the knowledge folder, or asks its MCP server, is marked as the knowledge base’s', async () => {
  const chat = await start(
    {
      instruction: 'A knowledge base is configured at /Users/dev/notes.',
      folder: '/Users/dev/notes',
      mcpServer: { id: 'docs-search', name: 'Docs', transport: 'stdio', command: 'docs-mcp' },
    },
    {
      steps: [
        { name: 'Read', input: { file_path: '/Users/dev/notes/product/naming.md' } },
        { name: 'Read', input: { file_path: 'src/index.ts' } },
        { name: 'Bash', kind: 'command', input: { command: 'cat /Users/dev/notes/README.md' } },
        { name: 'mcp__docs-search__search', kind: 'mcp', input: { query: 'app id' } },
      ],
    },
  )
  expect(chat.started.ok).toBe(true)
  if (!chat.started.ok) return
  expect((await chat.runtime.sendTurn({ sessionId: chat.started.session.sessionId, message: 'go' })).ok).toBe(true)
  const marks = chat.events
    .filter((next) => next.type === 'tool_started')
    .map((next) => [next.payload?.toolUseId, next.payload?.knowledge ?? null])
  expect(marks).toEqual([
    ['step-0', { kind: 'read', files: [{ path: '/Users/dev/notes/product/naming.md', name: 'product/naming.md' }] }],
    ['step-1', null],
    ['step-2', { kind: 'read', files: [{ path: '/Users/dev/notes/README.md', name: 'README.md' }] }],
    ['step-3', { kind: 'search' }],
  ])
})

test('a chat with no knowledge base marks no step', async () => {
  const chat = await start(null, { steps: [{ name: 'Read', input: { file_path: '/Users/dev/notes/a.md' } }] })
  if (!chat.started.ok) throw new Error('did not start')
  await chat.runtime.sendTurn({ sessionId: chat.started.session.sessionId, message: 'go' })
  const started = chat.events.filter((next) => next.type === 'tool_started')
  expect(started).toHaveLength(1)
  expect(started[0]?.payload?.knowledge).toBeUndefined()
})
