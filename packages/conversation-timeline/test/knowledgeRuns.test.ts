import { expect, test } from 'vitest'
import type { ConversationEvent, ConversationEventType } from '../src/protocol.js'
import { projectConversation, type TranscriptEntry } from '../src/conversationProjection.js'
import { deriveConversationRows } from '../src/conversationRows.js'
import { knowledgeFilesRead, splitKnowledgeRuns, usesKnowledge } from '../src/knowledgeRuns.js'

function event(type: ConversationEventType, at: number, payload: Record<string, unknown> = {}): ConversationEvent {
  return {
    id: `event-${at}`,
    sessionId: 'session',
    workspaceId: 'workspace',
    agentId: 'agent',
    providerId: 'claude-agent',
    modelId: 'model',
    type,
    createdAt: at,
    payload,
  }
}

const note = (name: string) => ({ path: `/Users/dev/notes/${name}`, name })
const readMark = (...names: string[]) => ({ kind: 'read', files: names.map(note) })

// Three notes read in a row between the turn's other work, then a search of
// the knowledge base's server.
const events: ConversationEvent[] = [
  event('user_message', 0, { turnId: 't1', text: 'Rename the product' }),
  event('turn_started', 1, { turnId: 't1' }),
  event('tool_started', 10, { turnId: 't1', toolUseId: 'grep', name: 'Grep', input: { pattern: 'Studio' } }),
  event('tool_output', 11, { turnId: 't1', toolUseId: 'grep', output: '3 matches' }),
  // Reported first without its input, then again with it and its mark.
  event('tool_started', 20, { turnId: 't1', toolUseId: 'r1', name: 'Read' }),
  event('tool_started', 21, {
    turnId: 't1',
    toolUseId: 'r1',
    name: 'Read',
    input: { file_path: '/Users/dev/notes/README.md' },
    knowledge: readMark('README.md'),
  }),
  event('tool_output', 22, { turnId: 't1', toolUseId: 'r1', output: '# Notes' }),
  event('tool_started', 30, { turnId: 't1', toolUseId: 'r2', name: 'Read', knowledge: readMark('product/naming.md') }),
  event('tool_started', 31, {
    turnId: 't1',
    toolUseId: 'r3',
    name: 'Bash',
    kind: 'command',
    knowledge: readMark('release/update-feed.md', 'README.md'),
  }),
  event('tool_started', 40, {
    turnId: 't1',
    toolUseId: 's1',
    name: 'mcp__docs__search',
    input: { query: 'app id' },
    knowledge: { kind: 'search' },
  }),
  event('tool_started', 50, { turnId: 't1', toolUseId: 'edit', name: 'Edit', input: { file_path: 'a.ts' } }),
  // A mark that is not one is dropped, as from a peer that wrote it wrong.
  event('tool_started', 60, { turnId: 't1', toolUseId: 'odd', name: 'Read', knowledge: { kind: 'read', files: [] } }),
]

const tools = () =>
  projectConversation(events).entries.filter(
    (entry): entry is Extract<TranscriptEntry, { kind: 'tool' }> => entry.kind === 'tool',
  )

test('the projection keeps the mark the machine that ran the chat put on a step', () => {
  const byId = new Map(tools().map((tool) => [tool.id, tool]))
  expect(byId.get('r1')?.knowledge).toEqual(readMark('README.md'))
  expect(byId.get('s1')?.knowledge).toEqual({ kind: 'search' })
  expect(byId.get('grep')?.knowledge).toBeUndefined()
  expect(byId.get('odd')?.knowledge).toBeUndefined()
})

test('a run of knowledge reads is one, each search its own, the other steps between them', () => {
  const runs = splitKnowledgeRuns(tools())
  expect(runs.map((run) => [run.kind, run.tools.map((tool) => tool.id)])).toEqual([
    ['steps', ['grep']],
    ['reads', ['r1', 'r2', 'r3']],
    ['search', ['s1']],
    ['steps', ['edit', 'odd']],
  ])
  // The files of a run, once each, in the order they were first read.
  expect(knowledgeFilesRead(runs[1]!.tools).map((file) => file.name)).toEqual([
    'README.md',
    'product/naming.md',
    'release/update-feed.md',
  ])
  // Two searches in a row are two questions.
  const search = tools().find((tool) => tool.id === 's1')!
  expect(splitKnowledgeRuns([search, { ...search, id: 's2' }]).map((run) => run.kind)).toEqual(['search', 'search'])
  expect(usesKnowledge(runs[0]!.tools)).toBe(false)
  expect(usesKnowledge(tools())).toBe(true)
})

test('a step reported again with input that is not the knowledge base’s loses its mark', () => {
  const again = [
    ...events,
    event('tool_started', 70, {
      turnId: 't1',
      toolUseId: 'r2',
      name: 'Read',
      input: { file_path: '/Users/dev/project/package.json' },
    }),
  ]
  const tool = projectConversation(again).entries.find((entry) => entry.kind === 'tool' && entry.id === 'r2')
  expect(tool && tool.kind === 'tool' ? tool.knowledge : 'missing').toBeUndefined()
})

test('a read that missed stays an ordinary step', () => {
  const runs = splitKnowledgeRuns(tools(), (tool) => tool.id === 'r2')
  expect(runs.map((run) => [run.kind, run.tools.map((tool) => tool.id)])).toEqual([
    ['steps', ['grep']],
    ['reads', ['r1']],
    ['steps', ['r2']],
    ['reads', ['r3']],
    ['search', ['s1']],
    ['steps', ['edit', 'odd']],
  ])
})

test('the phone’s rows carry the mark too', () => {
  const rows = deriveConversationRows(projectConversation(events)).rows
  const steps = rows.flatMap((row) => (row.kind === 'tools' ? row.tools : []))
  expect(steps.find((tool) => tool.id === 'r2')?.knowledge).toEqual(readMark('product/naming.md'))
})
