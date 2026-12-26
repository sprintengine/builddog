// What a chat's recorded events say, read back: the view after a rewind, the
// exchanges a provider is seeded with, where each agent took over, and where a
// fork cuts. Pure: events in, answers out, no session and no disk.

import { replyTextAfter, type ConversationStudioMessageReason } from '../../packages/conversation-protocol/src/public'
import { expandQuotesForAgent } from '../shared/chat-quotes'
import { referencesForAgent } from '../shared/chat-reference'
import {
  readConversationMessageOrigin,
  type ConversationEvent,
  type ConversationForkInput,
  type ConversationSwitchUndo,
} from '../shared/conversation-runtime'
import { parseConversationAttachedFiles } from '../shared/conversation/attachedFiles'
import { copy } from '../shared/copy'
import { attachedFilesContext } from './conversation-attached-files'
import type { ConversationMessage, ConversationProviderCursor } from './providers/conversation-provider-adapter'

/** An agent as a chat's events name it. */
export type ConversationAgent = { providerId: string; modelId: string }

// Cap on how many persisted events a transcript replay returns to the
// renderer; the JSONL on disk keeps everything.
export const MAX_TRANSCRIPT_REPLAY_EVENTS = 2000

// Whose words a message holds, by its recorded `origin`, as far as quotes go.
// A message with none is the person's. Of the messages Studio sends, only its
// relay of what the person wrote to one of the chat's sub-agents
// (`agent-message`, from `messageSubagent`) holds the person's words, and the
// quotes in them are the person's. Every other origin (a notice that passes on
// a sub-agent's result, a resume, a wake, a compaction) holds words that the
// person did not type. A send made on someone's behalf (`hookAs`) is not the
// person's either, but that is known only at the send.
const ORIGINS_WITH_THE_PERSONS_WORDS: ReadonlySet<ConversationStudioMessageReason> = new Set(['agent-message'])

export function thePersonsWords(value: unknown): boolean {
  const origin = readConversationMessageOrigin(value)
  return !origin || (origin.reason !== undefined && ORIGINS_WITH_THE_PERSONS_WORDS.has(origin.reason))
}

/** The events of the conversation as it stands: without the turns that a rewind took out of it. */
export function withoutRewound(events: ConversationEvent[]): ConversationEvent[] {
  const hidden = events.flatMap(({ type, seq, payload }) =>
    type === 'session_updated' && typeof payload?.rewoundFromSeq === 'number'
      ? [{ from: payload.rewoundFromSeq, before: seq ?? 0 }]
      : [],
  )
  if (!hidden.length) return events
  return events.filter(({ seq = 0 }) => !hidden.some((range) => seq >= range.from && seq < range.before))
}

/**
 * The finished exchanges of `events`, which no longer hold any turn that a
 * rewind took out. A `recap` has those that failed or were stopped too, and
 * the replies that no message asked for, as when background work finished.
 */
export function completedHistory(events: ConversationEvent[], options?: { recap?: boolean }): ConversationMessage[] {
  const history: ConversationMessage[] = []
  let user: string | undefined
  let assistant = ''
  for (const event of events) {
    if (event.type === 'user_message') {
      // The files a message attached ride beside its words in the transcript;
      // the history hands them back to the model as it first read them, and
      // its quotes expanded as they were when it was sent.
      //
      // A message that Studio sent with words that were not the person's
      // stays unexpanded, for a quote in it that was recorded before such
      // quotes were taken apart.
      const text = event.payload?.text
      const theirs = thePersonsWords(event.payload?.origin)
      user =
        typeof text === 'string'
          ? [
              theirs ? expandQuotesForAgent(text) : text,
              theirs ? referencesForAgent(text) : null,
              attachedFilesContext(parseConversationAttachedFiles(event.payload?.files) ?? []),
            ]
              .filter(Boolean)
              .join('\n\n')
          : undefined
      assistant = ''
    } else if (event.type === 'content_delta' && typeof event.payload?.text === 'string')
      assistant = replyTextAfter(assistant, event.payload)
    else if (
      (event.type === 'turn_completed' || (options?.recap && event.type === 'turn_failed')) &&
      (user !== undefined || options?.recap)
    ) {
      if (user !== undefined) history.push({ role: 'user', content: user })
      if (assistant) history.push({ role: 'assistant', content: assistant })
      user = undefined
      assistant = ''
    } else if (event.type === 'turn_failed') {
      user = undefined
      assistant = ''
    }
  }
  return history
}

// The first message with words: an image-only opener names nothing.
export function isWordedUserMessage(event: ConversationEvent): boolean {
  return (
    event.type === 'user_message' && typeof event.payload?.text === 'string' && event.payload.text.trim().length > 0
  )
}

/** When a log's last event was written, as the end of a read of it has it. */
export function lastEventTime(events: readonly ConversationEvent[]): number | undefined {
  const last = events.at(-1)?.createdAt
  return typeof last === 'number' && Number.isFinite(last) ? last : undefined
}

// A transcript can end mid-turn (the app died while streaming). Replaying it
// verbatim would leave the projection permanently "streaming" and block the
// composer, so unfinished turns are closed with synthetic interrupt events —
// not persisted, only appended to the replay result.
export function syntheticTurnClosures(events: ConversationEvent[], after: number): ConversationEvent[] {
  const openTurns = new Map<string, ConversationEvent>()
  for (const event of events) {
    const turnId = typeof event.payload?.turnId === 'string' ? event.payload.turnId : null
    if (!turnId) continue
    if (event.type === 'turn_started' || event.type === 'user_message') {
      if (!openTurns.has(turnId)) openTurns.set(turnId, event)
    } else if (event.type === 'turn_completed' || event.type === 'turn_failed') {
      openTurns.delete(turnId)
    }
  }
  let sequence = 0
  return Array.from(openTurns.entries()).map(([turnId, source]) => ({
    id: `conv_evt_replay_close_${++sequence}`,
    seq: after + sequence,
    sessionId: source.sessionId,
    workspaceId: source.workspaceId,
    agentId: source.agentId,
    providerId: source.providerId,
    modelId: source.modelId,
    type: 'turn_failed',
    createdAt: source.createdAt,
    payload: { turnId, reason: 'interrupted', message: copy.main.conversationRuntime.theAppClosedWhileThis },
  }))
}

/** A turn end's `providerCursor`, as the adapter recorded it; null when absent or malformed. */
export function readProviderCursor(value: unknown): ConversationProviderCursor | null {
  if (!value || typeof value !== 'object') return null
  const { sessionId, at } = value as Record<string, unknown>
  if (typeof sessionId !== 'string' || !sessionId.trim()) return null
  return { sessionId, at: typeof at === 'string' && at ? at : null }
}

/** The chat's title as its transcript last named it, when it did. */
export function latestConversationTitle(events: readonly ConversationEvent[]): string | null {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const title = events[index]?.payload?.conversationTitle
    if (typeof title === 'string' && title.trim()) return title.trim()
  }
  return null
}

/** A `context_handed_off` that moves the chat to the agent it is stamped with. */
export function movePayload(
  path: string,
  from: ConversationAgent | undefined,
  agentName: string | undefined,
): Record<string, unknown> {
  return {
    path,
    seedOwed: true,
    providerSessionId: null,
    ...(from ? { from } : {}),
    ...(agentName ? { agentName } : {}),
  }
}

/** The agent that a chat left, when the event is its move to another one (`switchAgent`). */
export function movedFrom(event: ConversationEvent): ConversationAgent | undefined {
  return event.type === 'context_handed_off' ? agentLeft(event) : undefined
}

/** `movedFrom`, or the agent that a chat with no messages left, which no line shows. */
export function switchedFrom(event: ConversationEvent): ConversationAgent | undefined {
  return movedFrom(event) ?? (event.type === 'session_updated' ? agentLeft(event) : undefined)
}

/** What a move to another agent that nothing has been sent to yet puts back, when the event is one that can be undone. */
export function switchUndo(event: ConversationEvent): ConversationSwitchUndo | undefined {
  const undo = event.payload?.undo
  return switchedFrom(event) && typeof undo === 'object' && undo !== null ? undo : undefined
}

function agentLeft(event: ConversationEvent): ConversationAgent | undefined {
  const from = event.payload?.from as Partial<ConversationAgent> | undefined
  return typeof from?.providerId === 'string' && typeof from.modelId === 'string'
    ? { providerId: from.providerId, modelId: from.modelId }
    : undefined
}

/**
 * The file a handoff mark owes the next message, when the event is one: the
 * handoff itself, or a rewind back to the start of the session it began
 * (`handoffSeedOwed`), before any message carried the pointer.
 */
export function handoffMarkPath(event: ConversationEvent, providerId: string): string | undefined {
  if (event.providerId !== providerId) return undefined
  const path =
    event.type === 'context_handed_off'
      ? event.payload?.path
      : event.type === 'session_updated'
        ? event.payload?.handoffSeedOwed
        : undefined
  return typeof path === 'string' && path.trim() ? path : undefined
}

/**
 * Whether a stored message opened with a slash command, which the CLI runs
 * rather than reads, so it carries no handoff's pointer (the provider keeps
 * it for the next message).
 */
export function opensWithSlash(event: ConversationEvent): boolean {
  const text = event.payload?.text
  return typeof text === 'string' && text.trimStart().startsWith('/')
}

/** The mark a fork's transcript starts from (`forkAtTurn`). */
export function isForkMark(event: ConversationEvent): boolean {
  const from = event.payload?.forkedFrom
  return event.type === 'session_updated' && Boolean(from) && typeof from === 'object'
}

type ForkPlan = {
  ok: true
  // What the fork holds, oldest first, as stored (a run of deltas is one event).
  kept: ConversationEvent[]
  // The parent's message the fork was made at: the one it stops before, or
  // the one that opened the turn it ends with.
  fromSeq: number
  cursor: ConversationProviderCursor | null
  exact: boolean
  latest: boolean
  // Whose part of the chat it was forked in, when another agent has it now.
  movedFrom?: ConversationAgent
}

/**
 * Where a fork cuts the parent's transcript and where the provider stood
 * there, from the stored events read oldest first. The view's turns only:
 * those a rewind hid stay behind, and so do the marks that refer to the
 * parent's numbering (rewinds, reverts) and its title. Forked at a user
 * message, the cut is before it; at a reply, after that turn's end. The
 * cursor is read back from the cut as a rewind reads it (findRewindTarget):
 * the newest turn end that recorded one, past turns that never reached the
 * provider; a message joined to the turn before it by a steer goes back with
 * that turn's own message, and a reply that was joined has no point of its
 * own (`exact` false). The copy keeps the newest events up to
 * MAX_TRANSCRIPT_REPLAY_EVENTS, from a turn's start.
 */
export function planFork(
  stored: ConversationEvent[],
  input: ConversationForkInput,
  providerId: string,
): ForkPlan | { ok: false; message: string } {
  const visible = withoutRewound(stored).filter((event) => {
    const payload = event.payload ?? {}
    return !(
      event.type === 'session_updated' &&
      (typeof payload.rewoundFromSeq === 'number' ||
        typeof payload.revertedAfterSeq === 'number' ||
        typeof payload.conversationTitle === 'string')
    )
  })
  const turnOf = (event: ConversationEvent) =>
    typeof event.payload?.turnId === 'string' ? event.payload.turnId : undefined
  const isTurnEnd = (event: ConversationEvent) => event.type === 'turn_completed' || event.type === 'turn_failed'
  let cut: number
  let fromSeq: number
  if (input.side === 'user') {
    cut = visible.findIndex((event) => event.type === 'user_message' && event.seq === input.turnSeq)
    if (cut === -1) return { ok: false, message: copy.main.conversationRuntime.thatMessageIsNoLonger }
    fromSeq = input.turnSeq
  } else {
    const end = visible.findLastIndex((event) => isTurnEnd(event) && turnOf(event) === input.turnId)
    if (end === -1)
      return {
        ok: false,
        message: visible.some((event) => turnOf(event) === input.turnId)
          ? copy.main.conversationRuntime.onlyAReplyThatHas
          : copy.main.conversationRuntime.thatReplyIsNoLonger,
      }
    cut = end + 1
    const opened = visible.find((event) => event.type === 'user_message' && turnOf(event) === input.turnId)
    fromSeq = opened?.seq ?? visible[end].seq ?? 0
  }

  const joined = new Set<string>()
  const unreached = new Set<string>()
  let cursor: ConversationProviderCursor | null = null
  let uncharted = false
  let moved: ConversationAgent | undefined
  for (let index = cut - 1; index >= 0; index--) {
    const event = visible[index]
    const turnId = turnOf(event)
    moved = movedFrom(event)
    if (!moved && event.providerId !== providerId && (isTurnEnd(event) || event.type === 'user_message'))
      moved = { providerId: event.providerId, modelId: event.modelId }
    if (moved) break
    if (isTurnEnd(event)) {
      // Only a cursor the fork's own provider wrote: a transcript that moved
      // between runtimes holds the other one's too, which means nothing here.
      const found = event.providerId === providerId ? readProviderCursor(event.payload?.providerCursor) : null
      if (found?.at) {
        cursor = found
        break
      }
      if (turnId && event.payload?.steered === true) joined.add(turnId)
      const reason = event.payload?.reason
      if (turnId && !found && (reason === 'runtime' || reason === 'spawn')) unreached.add(turnId)
      continue
    }
    if (event.type !== 'user_message') continue
    if (turnId && joined.has(turnId)) {
      // Forked at a reply a steer ended, there is no point between it and the
      // message that joined it to go back to.
      if (input.side === 'assistant') {
        uncharted = true
        break
      }
      cut = index
      continue
    }
    if (!(turnId && unreached.has(turnId))) {
      uncharted = true
      break
    }
  }

  // Nothing the provider has seen comes after the cut: no message, and no
  // turn it opened by itself.
  const latest = !visible.slice(cut).some((event) => event.type === 'user_message' || event.type === 'turn_started')
  let kept = visible.slice(0, cut)
  if (kept.length > MAX_TRANSCRIPT_REPLAY_EVENTS) {
    const from = kept.length - MAX_TRANSCRIPT_REPLAY_EVENTS
    const start = kept.findIndex((event, index) => index >= from && event.type === 'user_message')
    kept = kept.slice(start === -1 ? from : start)
  }
  // A handoff no kept message came after says nothing about the fork: it
  // starts from the session before it, where the cursor above points.
  const handoff = kept.findLastIndex((event) => event.type === 'context_handed_off')
  if (handoff >= 0 && !kept.slice(handoff + 1).some((event) => event.type === 'user_message'))
    kept = kept.filter((_, index) => index !== handoff)
  return {
    ok: true,
    kept,
    fromSeq,
    cursor,
    exact: cursor !== null || !uncharted,
    latest,
    ...(moved ? { movedFrom: moved } : {}),
  }
}

// A parent's event as its fork keeps it. A turn's checkpoint belongs to the
// parent, whose refs the fork has none of, so its changed-files card and
// revert stay with the parent.
export function forkedPayload(event: ConversationEvent): ConversationEvent['payload'] {
  if (!event.payload || (event.type !== 'turn_completed' && event.type !== 'turn_failed')) return event.payload
  const {
    checkpointTurnSeq: _seq,
    checkpointAvailable: _available,
    checkpointSummary: _summary,
    ...rest
  } = event.payload
  return rest
}
