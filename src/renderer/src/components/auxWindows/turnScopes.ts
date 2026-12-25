import type {
  ConversationCheckpointFile,
  ConversationDiffResult,
  ConversationTurnCheckpoint,
  ConversationTurnDiffResult,
} from '../../../../shared/conversation-runtime'
import { copy } from '../../../../shared/copy'
import { errorMessage } from '../../../../shared/errors'
import type { DiffScopeSelection, DiffTurnSelection } from '../../../../shared/workspace'
import { formatTimeOfDay } from '../../utils/clockFormat'
import { joinFilePath } from '../../utils/paths'
import type { DiffFileItem } from './diffFileList'
import type { DiffScope, DiffScopeFlyout, DiffSides } from './diffSource'
import { diffSideNames } from './diffToolbarModel'

// A chat's turns as scopes of its diff: the whole conversation, its latest
// turn, and each turn on its own. They are read from the checkpoints that the
// app takes before and after each turn, on this computer or on the chat's own
// machine, so the same scopes work for a paired chat.

/** How a diff source reads a chat's turns: the chat's own `conversationDiff` and `turnDiff`. */
export type TurnCheckpointReader = {
  conversation(path?: string): Promise<ConversationDiffResult>
  turn(turnSeq: number, path?: string): Promise<ConversationTurnDiffResult>
}

export function isTurnSelection(selection: DiffScopeSelection): selection is DiffTurnSelection {
  return selection.kind === 'conversation' || selection.kind === 'latest-turn' || selection.kind === 'turn'
}

/** A turn scope's id in the filter. */
export function turnScopeIdOf(selection: DiffTurnSelection): string {
  return selection.kind === 'turn' ? `turn:${selection.turnSeq}` : selection.kind
}

/** The turn scope that an id names, or null for an id that names none. */
export function turnSelectionOfScope(id: string): DiffTurnSelection | null {
  if (id === 'conversation' || id === 'latest-turn') return { kind: id }
  const turnSeq = id.startsWith('turn:') ? Number(id.slice('turn:'.length)) : NaN
  return Number.isSafeInteger(turnSeq) && turnSeq > 0 ? { kind: 'turn', turnSeq } : null
}

/**
 * What a turn scope reads once the turns are known: one turn, with when it
 * started, or the conversation from its first turn to its last.
 */
export type TurnSpan =
  { kind: 'turn'; turnSeq: number; at: number } | { kind: 'conversation'; first: number; last: number }

/** The span that a turn scope reads, or null when the chat has no such turn that changed files. */
export function turnSpanOf(
  selection: DiffTurnSelection,
  turns: readonly ConversationTurnCheckpoint[],
): TurnSpan | null {
  const first = turns[0]
  const last = turns.at(-1)
  const turn =
    selection.kind === 'turn'
      ? turns.find((each) => each.turnSeq === selection.turnSeq)
      : selection.kind === 'latest-turn'
        ? last
        : undefined
  if (turn) return { kind: 'turn', turnSeq: turn.turnSeq, at: turn.at }
  if (selection.kind !== 'conversation' || !first || !last) return null
  return { kind: 'conversation', first: first.turnSeq, last: last.turnSeq }
}

/** What a span reads, as a string: two spans with the same key read the same snapshots. */
export function turnSpanKeyOf(span: TurnSpan | null): string {
  if (!span) return ''
  return span.kind === 'turn' ? `turn:${span.turnSeq}` : `conversation:${span.first}-${span.last}`
}

/** A file of a turn scope: its path in the checkout, and the span that it is read from. */
export type TurnDiffItem = DiffFileItem & { kind: 'change'; span: TurnSpan; binary: boolean }

export function isTurnItem(item: DiffFileItem): item is TurnDiffItem {
  return item.kind === 'change' && 'span' in item
}

const STATUS: Record<ConversationCheckpointFile['status'], DiffFileItem['status']> = {
  added: 'new',
  modified: 'modified',
  deleted: 'deleted',
}

/** A turn scope's files, in path order, under the checkout's `root`. */
export function turnItemsFrom(
  files: readonly ConversationCheckpointFile[],
  root: string,
  span: TurnSpan,
): TurnDiffItem[] {
  return files
    .map((file) => ({
      path: joinFilePath(root, file.path),
      relativePath: file.path,
      status: STATUS[file.status],
      kind: 'change' as const,
      additions: file.addedLines,
      deletions: file.removedLines,
      binary: file.binary,
      span,
    }))
    .sort((a, b) => a.relativePath.localeCompare(b.relativePath))
}

/** The names over a turn scope's two sides: before and after the turns, or a new or deleted file. */
function turnSideNames(item: TurnDiffItem): { base: string; current: string } {
  const words = copy.auxWindows.turnScopes
  const time = item.span.kind === 'turn' ? turnTime(item.span.at) : null
  return {
    base:
      item.status === 'new'
        ? copy.auxWindows.diffToolbarModel.newFile
        : time
          ? words.beforeTurnAt(time)
          : words.beforeFirstTurn,
    current:
      item.status === 'deleted'
        ? copy.auxWindows.diffToolbarModel.deleted
        : time
          ? words.afterTurnAt(time)
          : words.afterLatestTurn,
  }
}

/** The names over the two sides of a checkout's file: a turn's before and after, or git's own. */
export function checkoutSideNames(item: DiffFileItem): { base: string; current: string } {
  return isTurnItem(item) ? turnSideNames(item) : diffSideNames(item)
}

/**
 * Says when a turn scope's file may read differently, for the viewed marks: a
 * turn's sides never change; the conversation's change when a turn is added.
 */
export function turnProbe(item: TurnDiffItem): string {
  return item.span.kind === 'turn' ? 'revisions' : `turns:${item.span.last}`
}

/** One file's two sides in a turn scope, as the chat's checkpoints hold them. */
export async function readTurnSides(reader: TurnCheckpointReader, item: TurnDiffItem): Promise<DiffSides> {
  if (item.binary) return { state: 'binary' }
  try {
    const read =
      item.span.kind === 'turn'
        ? await reader.turn(item.span.turnSeq, item.relativePath)
        : await reader.conversation(item.relativePath)
    if (!read.ok) return { state: 'error', message: read.message }
    return { state: 'ready', original: read.original ?? '', modified: read.modified ?? '' }
  } catch (failure) {
    return { state: 'error', message: errorMessage(failure) }
  }
}

/**
 * When a turn started, as the filter says it: the time of day, and the date on
 * another day. With `seconds`, to the second, for turns that started in the
 * same minute.
 */
export function turnTime(at: number, { now = Date.now(), seconds = false } = {}): string {
  const sameDay = new Date(at).toDateString() === new Date(now).toDateString()
  return formatTimeOfDay(at, {
    ...(sameDay ? {} : { month: 'short', day: 'numeric' }),
    hour: 'numeric',
    minute: '2-digit',
    ...(seconds ? { second: '2-digit' } : {}),
  })
}

/**
 * A chat's turns as the filter's rows: the whole conversation and the latest
 * turn among the plain rows, and a Turn row whose flyout lists each turn,
 * newest first, with its time.
 */
export function turnScopeRows(turns: readonly ConversationTurnCheckpoint[]): {
  plain: DiffScope[]
  flyout: DiffScopeFlyout
} | null {
  const latest = turns.at(-1)
  if (!latest) return null
  const words = copy.auxWindows.turnScopes
  const minutes = turns.map((turn) => turnTime(turn.at))
  const seconds = new Set(minutes).size < minutes.length
  return {
    plain: [
      { id: 'conversation', label: words.thisConversation },
      { id: 'latest-turn', label: words.latestTurn, hint: turnTime(latest.at) },
    ],
    flyout: {
      kind: 'flyout',
      id: 'turns',
      label: words.turn,
      scopes: [...turns]
        .reverse()
        .map((turn) => ({ id: `turn:${turn.turnSeq}`, label: turnTime(turn.at, { seconds }) })),
    },
  }
}
