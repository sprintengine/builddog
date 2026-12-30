import type { ConversationDecisionRow, ConversationTimelineRow } from './conversationTimeline.js'
import type { TranscriptEntry, TranscriptToolEntry } from './conversationProjection.js'
import { isArtifactSave, isCliToolOffer, isFileView, isPluginOffer } from './turnFolds.js'
import { stepStandsApart, type WorkBlock } from './workRuns.js'

// The chat of a project's own agent, for every view that draws one. The person
// talks to that agent about the work, and the work itself is in the threads.
// So its chat shows what was said, the threads that it started, what it made
// or asks for, and what went wrong with a turn, and leaves out how it got there
// (owner ruling 2026-12-30): its steps, its thinking, its use of the knowledge
// base, the permissions that single steps were given, and the times that its
// context was shortened without the person asking. A thread, a second agent in
// the project's chat and every other chat show all of it, as before.

/** Whether a step is for the person, so that a chat that hides its agent's work still shows it. */
export function stepShownWithoutWork(tool: TranscriptToolEntry): boolean {
  if (!stepStandsApart(tool)) return false
  // Until these have answered there is no card to draw, only a step that runs.
  const cardComesWithTheAnswer = isArtifactSave(tool) || isFileView(tool) || isPluginOffer(tool) || isCliToolOffer(tool)
  return !(cardComesWithTheAnswer && tool.status === 'running')
}

/** A turn's blocks without the agent's work: its words, the agents that it sent off, and what is for the person. */
export function blocksWithoutWork(blocks: readonly WorkBlock<TranscriptToolEntry>[]): WorkBlock<TranscriptToolEntry>[] {
  return blocks.filter(
    (block) =>
      block.kind === 'words' || block.kind === 'agent' || (block.kind === 'apart' && stepShownWithoutWork(block.step)),
  )
}

/** Whether the context was shortened by itself. One that the person asked for, or cleared, is theirs to see. */
export function compactedByItself(
  entry: Pick<
    Extract<TranscriptEntry, { kind: 'compaction' }>,
    'trigger' | 'beforeCacheExpiry' | 'askedByAgent' | 'cleared'
  >,
): boolean {
  return !entry.cleared && (entry.trigger === 'auto' || entry.beforeCacheExpiry === true || entry.askedByAgent === true)
}

type AssistantRow = Extract<ConversationTimelineRow, { kind: 'assistant' }>

// A permission is about one step. A question and a plan are the person's own answers.
const answersThePerson = (row: ConversationDecisionRow): boolean =>
  row.kind === 'decision' && (row.entry.requestKind === 'question' || row.entry.requestKind === 'plan')

function showsWithoutWork({ entry, tools, decisions }: AssistantRow): boolean {
  return (
    /\S/u.test(entry.text) ||
    entry.status === 'failed' ||
    entry.status === 'interrupted' ||
    decisions.length > 0 ||
    (entry.intermediateText ?? []).some((part) => /\S/u.test(part.text)) ||
    tools.some((tool) => tool.subagentLane || stepShownWithoutWork(tool)) ||
    (entry.checkpointAvailable === true && (entry.checkpointSummary?.files ?? 0) > 0)
  )
}

// A row that lost some of its decisions, kept for as long as the row that it
// was made from, so that a token elsewhere does not draw it again.
const trimmed = new WeakMap<ConversationTimelineRow, ConversationTimelineRow>()

function withoutPermissions<Row extends Extract<ConversationTimelineRow, { decisions: unknown }>>(row: Row): Row {
  if (row.decisions.every(answersThePerson)) return row
  const kept = trimmed.get(row)
  if (kept) return kept as Row
  const next = { ...row, decisions: row.decisions.filter(answersThePerson) }
  trimmed.set(row, next)
  return next
}

/** The timeline's rows as the chat of a project's own agent draws them. A turn that only worked has none. */
export function projectChatRows(rows: readonly ConversationTimelineRow[]): ConversationTimelineRow[] {
  return rows.flatMap((row): ConversationTimelineRow[] => {
    if (row.kind === 'compaction') return compactedByItself(row.entry) ? [] : [row]
    if (row.kind === 'approval') {
      const shown = withoutPermissions(row)
      return shown.decisions.length ? [shown] : []
    }
    if (row.kind !== 'assistant') return [row]
    const shown = withoutPermissions(row)
    return showsWithoutWork(shown) ? [shown] : []
  })
}
