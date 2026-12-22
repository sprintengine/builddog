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
