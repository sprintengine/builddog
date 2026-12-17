import { expect, test } from 'vitest'
import type { ConversationEvent, ConversationEventType } from '../src/protocol.js'
import { projectConversation, type TranscriptToolEntry } from '../src/conversationProjection.js'
import { deriveConversationRows } from '../src/conversationRows.js'
import {
  countChangedLines,
  countEditLines,
  countPatchLines,
  lineCountedStep,
  stepLineCounts,
  stepsLineCounts,
} from '../src/editLineCounts.js'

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

test('an edit counts only the lines that differ, and replace_all does not change the count', () => {
  const input = {
    file_path: '/Users/dev/app/a.ts',
    old_string: 'const a = 1\nconst b = 2\nconst c = 3',
    new_string: 'const a = 1\nconst b = 20\nconst c = 3\nconst d = 4',
  }
  expect(countEditLines(input)).toEqual({ added: 2, removed: 1 })
  expect(countEditLines({ ...input, replace_all: true })).toEqual({ added: 2, removed: 1 })
  // A line kept between two changed ones is not counted.
  expect(countChangedLines('a\nkeep\nb\n', 'A\nkeep\nB\n')).toEqual({ added: 2, removed: 2 })
  // A final newline ends the last line rather than adding one.
  expect(countChangedLines('', 'one\ntwo\n')).toEqual({ added: 2, removed: 0 })
  expect(countEditLines({ oldText: 'x', newText: '' })).toEqual({ added: 0, removed: 1 })
})

test('a MultiEdit sums its edits, and a Write counts every line as added', () => {
  expect(
    countEditLines({
      file_path: 'b.ts',
      edits: [
        { old_string: 'a', new_string: 'a\nb' },
        { old_string: 'c\nd', new_string: 'e' },
      ],
    }),
  ).toEqual({ added: 2, removed: 2 })
  expect(countEditLines({ file_path: 'c.ts', content: 'one\ntwo\nthree\n' })).toEqual({ added: 3, removed: 0 })
})

test('a unified diff counts the lines inside its hunks, and a Codex patch the lines it marks', () => {
  // The removed line's own text begins with "-- ", which a file header would.
  const unified =
    'diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -1,2 +1,3 @@\n keep\n--- old\n+new\n+more\n@@ -9 +10,0 @@\n-gone\n'
  expect(countPatchLines(unified)).toEqual({ added: 2, removed: 2 })
  expect(countEditLines({ edits: [{ path: 'src/a.ts', patch: '@@ -1 +1 @@\n-old\n+new\n' }] })).toEqual({
    added: 1,
    removed: 1,
  })
  const codex =
    '*** Begin Patch\n*** Add File: src/new.ts\n+one\n+two\n*** Update File: src/old.ts\n@@ fn\n keep\n-was\n+is\n*** End Patch'
  expect(countEditLines({ path: 'src/new.ts', patch: codex })).toEqual({ added: 3, removed: 1 })
  expect(countEditLines({ input: codex })).toEqual({ added: 3, removed: 1 })
  // Text that is no patch at all cannot be counted.
  expect(countPatchLines('just some contents')).toBeUndefined()
})

test('a step that is not a file change, or that changed nothing, has no counts', () => {
  expect(countEditLines({ command: 'npm test' })).toBeUndefined()
  expect(stepLineCounts({ name: 'Bash', input: { command: 'npm test', content: 'x' } })).toBeUndefined()
  const edit = { name: 'Edit', input: { file_path: 'a.ts', old_string: 'a', new_string: 'b' } }
  expect(stepLineCounts(edit)).toEqual({ added: 1, removed: 1 })
  expect(stepLineCounts({ ...edit, status: 'error' })).toBeUndefined()
  expect(stepLineCounts({ ...edit, status: 'declined' })).toBeUndefined()
  // A group with no edits shows no counts at all.
  expect(
    stepsLineCounts([
      { name: 'Bash', input: { command: 'ls' } },
      { name: 'Read', input: { file_path: 'a.ts' } },
    ]),
  ).toBeUndefined()
})

test('an input cut short for the wire reads the counts that its event carried', () => {
  const step = {
    name: 'Write',
    input: { file_path: 'a.ts', content: 'only the head' },
    inputTruncated: true,
    addedLines: 120,
    removedLines: 0,
  }
  expect(stepLineCounts(step)).toEqual({ added: 120, removed: 0 })
  expect(stepLineCounts({ ...step, addedLines: undefined, removedLines: undefined })).toBeUndefined()
})

test('a run of steps sums its edits, from the projection to the rows that both clients draw', () => {
  const events: ConversationEvent[] = [
    event('user_message', 0, { turnId: 't1', text: 'Keep each token’s offset' }),
    event('turn_started', 1, { turnId: 't1' }),
    event('tool_started', 10, {
      turnId: 't1',
      toolUseId: 'e1',
      name: 'Edit',
      input: { file_path: 'src/lexer.ts', old_string: 'a\nb', new_string: 'a\nB\nc' },
    }),
    event('tool_output', 11, { turnId: 't1', toolUseId: 'e1', output: 'ok' }),
    event('tool_started', 20, { turnId: 't1', toolUseId: 'b1', name: 'Bash', input: { command: 'npm test' } }),
    event('tool_output', 21, { turnId: 't1', toolUseId: 'b1', output: 'pass' }),
    event('tool_started', 30, {
      turnId: 't1',
      toolUseId: 'w1',
      name: 'Write',
      input: { file_path: 'src/span.ts', content: 'head only' },
      inputTruncated: true,
      addedLines: 30,
      removedLines: 0,
    }),
    event('tool_output', 31, { turnId: 't1', toolUseId: 'w1', output: 'ok' }),
    event('turn_completed', 40, { turnId: 't1' }),
  ]
  const projection = projectConversation(events)
  const tools = projection.entries.filter((entry): entry is TranscriptToolEntry => entry.kind === 'tool')
  expect(stepsLineCounts(tools.map(lineCountedStep))).toEqual({ added: 32, removed: 1 })

  const rowTools = deriveConversationRows(projection).rows.flatMap((row) => (row.kind === 'tools' ? row.tools : []))
  expect(rowTools.map((tool) => tool.id)).toEqual(['e1', 'b1', 'w1'])
  expect(stepsLineCounts(rowTools)).toEqual({ added: 32, removed: 1 })
})
