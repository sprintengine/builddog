// A tool call as an ACP agent reports it, over several updates, read into the
// one shape that the chat's steps and approval cards are made from. What every
// agent shares is here. An agent that words its calls in names of its own has
// a reader in its profile (`AcpProfile.readTool`), which turns them into the
// shared names before anything else looks, so the desktop, the phone and a
// paired machine all get them right from the event itself.

import type { ToolCallContent, ToolCallLocation, ToolCallStatus, ToolKind } from '@agentclientprotocol/sdk/unstable'

export type AcpToolCall = {
  toolCallId: string
  title?: string | null
  name?: string | null
  kind?: ToolKind | null
  status?: ToolCallStatus | null
  rawInput?: unknown
  rawOutput?: unknown
  content?: ToolCallContent[] | null
  locations?: ToolCallLocation[] | null
}

/** A call as an agent's own reader hands it back: in the shared names, with what only that agent's words told. */
export type AcpToolReading = AcpToolCall & {
  /** The call is the agent's checklist, or starts a subagent, under a name that does not say so. */
  role?: 'todo' | 'subagent'
}

type AcpDiff = Extract<ToolCallContent, { type: 'diff' }>

// The most text of a change that an approval card carries. The card is kept
// with the transcript, and a multi-megabyte change would dominate it; a larger
// one is approved by its files alone.
const APPROVAL_CHANGE_CHARS = 256 * 1024

const record = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null

/**
 * A call with an update laid over what was known of it. A field that an update
 * leaves out, or sends as null, is unchanged; that is what null means in ACP.
 */
export function mergeAcpToolCall(prior: AcpToolCall | undefined, update: AcpToolCall): AcpToolCall {
  return {
    ...prior,
    ...Object.fromEntries(Object.entries(update).filter(([, value]) => value !== undefined && value !== null)),
  } as AcpToolCall
}

/**
 * A permission request's call, with what its updates already said filled in: an
 * agent may name the call by its id alone. An empty input says nothing, so it
 * does not hide the one that is known.
 */
export function acpRequestedToolCall(prior: AcpToolCall | undefined, requested: AcpToolCall): AcpToolCall {
  const input = record(requested.rawInput)
  const silent = prior?.rawInput !== undefined && input !== null && Object.keys(input).length === 0
  return mergeAcpToolCall(prior, silent ? { ...requested, rawInput: undefined } : requested)
}

export const acpDiffs = (call: AcpToolCall): AcpDiff[] =>
  (call.content ?? []).filter((entry): entry is AcpDiff => entry.type === 'diff')

/** A step's input with the changes that it made: one in the input itself, several as `edits`, each with its file. */
export function withAcpDiffs(rawInput: unknown, diffs: readonly AcpDiff[]): unknown {
  if (diffs.length === 0) return rawInput
  const edits = diffs.map((diff) => ({ path: diff.path, oldText: diff.oldText ?? '', newText: diff.newText }))
  return { ...record(rawInput), ...(edits.length === 1 ? edits[0] : { edits }) }
}

/** The changes an approval card shows, or only the files when they are too large to keep with the transcript. */
export function withRequestedAcpDiffs(rawInput: unknown, diffs: readonly AcpDiff[]): unknown {
  const size = diffs.reduce((sum, diff) => sum + (diff.oldText?.length ?? 0) + diff.newText.length, 0)
  if (size <= APPROVAL_CHANGE_CHARS) return withAcpDiffs(rawInput, diffs)
  const files = diffs.map((diff) => ({ path: diff.path }))
  return { ...record(rawInput), ...(files.length === 1 ? files[0] : { edits: files }) }
}

const PATH_KEYS = ['path', 'file_path', 'filePath']

/** An edit's input, naming its file where the agent gave the file only as the call's one location. */
export function withLocatedFile(input: unknown, locations: readonly ToolCallLocation[] | null | undefined): unknown {
  const named = record(input) ?? {}
  if (locations?.length !== 1 || 'edits' in named || PATH_KEYS.some((key) => typeof named[key] === 'string'))
    return input
  return { ...named, path: locations[0]!.path }
}

// ── Cursor ────────────────────────────────────────────────────────────────

// A new file's diff as Cursor sends it. It has no full text for one, so it cuts
// a patch into its old and new sides a line at a time, and the patch's two
// file headers, less their first character, land in the text.
const CURSOR_NEW_FILE_OLD = '-- /dev/null'
const CURSOR_NEW_FILE_HEADER = /^\+\+ b\/[^\n]*(?:\n|$)/u

function cursorDiff(entry: ToolCallContent): ToolCallContent {
  if (entry.type !== 'diff' || entry.oldText !== CURSOR_NEW_FILE_OLD || !CURSOR_NEW_FILE_HEADER.test(entry.newText))
    return entry
  return { ...entry, oldText: null, newText: entry.newText.replace(CURSOR_NEW_FILE_HEADER, '') }
}

/**
 * Cursor's calls. The tools that ACP has no kind for are titled with what they
 * do ("Update TODOs: Write the test") and named in the input's `_toolName`. A
 * checklist's statuses are its own protocol's names (`TODO_STATUS_IN_PROGRESS`).
 */
export function readCursorToolCall(call: AcpToolCall): AcpToolReading {
  const { _toolName: tool, ...input } = record(call.rawInput) ?? {}
  if (tool === 'task') return { ...call, rawInput: input, role: 'subagent' }
  if (tool === 'updateTodos') {
    const todos = Array.isArray(input.todos)
      ? input.todos.map((todo) => {
          const { status } = record(todo) ?? {}
          return typeof status === 'string'
            ? { ...record(todo), status: status.replace(/^TODO_STATUS_/u, '').toLowerCase() }
            : todo
        })
      : undefined
    return { ...call, rawInput: todos ? { ...input, todos } : input, role: 'todo' }
  }
  return call.content ? { ...call, content: call.content.map(cursorDiff) } : call
}
