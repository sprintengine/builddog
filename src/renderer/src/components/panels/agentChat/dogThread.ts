// Dog's chat, drawn as a text-message thread between two people (owner ruling
// 2026-12-11): the person's messages and his words are bubbles, and none of his
// work shows. His steps, his thinking and Studio's notes to him are left out,
// and while he works a single line under the last bubble says, in a few words,
// what he is doing now. What the person has to act on stays: a card that he
// showed them (a surface, a file, a plugin offer), a decision, and an error
// that ended his turn. The owner decided that seeing what he really did does
// not matter here, so nothing here opens his steps.
//
// The rows are the timeline's own (`deriveConversationTimelineRows`), filtered,
// so the list, Find, the minimap and the unread divider read them as they read
// any chat's. `DogThreadRow` (dogThreadRow.tsx) draws them.

import { copy } from '../../../../../shared/copy'
import { inferConversationToolKind } from '../../../../../shared/conversation/toolKind'
import type { ConversationTimelineRow } from './conversationTimeline'
import type { TranscriptEntry, TranscriptToolEntry } from './conversationProjection'
import { transcriptCardOf } from './transcriptCards'
import { agentSurfaceCall } from './turnFolds'

const t = copy.panels.agentChat.dogThread

type AssistantRow = Extract<ConversationTimelineRow, { kind: 'assistant' }>
type WorkingRow = Extract<ConversationTimelineRow, { kind: 'working' }>
type AssistantEntry = Extract<TranscriptEntry, { kind: 'assistant' }>

// The BuildDog MCP server's id, as the timeline package spells it out.
const STUDIO_SERVER_ID = 'sprintengine-studio'

/**
 * A BuildDog MCP tool's own name, under any runtime's spelling of it
 * (`mcp__sprintengine-studio__agent_launch`, `sprintengine-studio.agent_launch`,
 * or `agent_launch` with the server named beside it). Null for any other tool.
 */
function studioToolName(tool: Pick<TranscriptToolEntry, 'name' | 'serverName'>): string | null {
  const at = tool.name.lastIndexOf(STUDIO_SERVER_ID)
  if (at >= 0) return tool.name.slice(at + STUDIO_SERVER_ID.length).replace(/^[_.:/]+/u, '')
  return tool.serverName === STUDIO_SERVER_ID ? tool.name : null
}

/** What the line under the last bubble says while he runs a step: a few words for the kind of step. */
export function dogStepLabel(tool: TranscriptToolEntry): string {
  const studio = studioToolName(tool)
  if (studio !== null) {
    // A question he drew waits on the person, not on him.
    if (agentSurfaceCall(tool) === 'ask') return t.waitingForYou
    return /^(agent|conversation|subagent)[._]/u.test(studio) ? t.checkingAgents : t.checkingBuildDog
  }
  switch (tool.toolKind ?? inferConversationToolKind(tool.name)) {
    case 'file_read':
    case 'list':
      return t.readingFiles
    case 'search':
      return t.searchingFiles
    case 'file_edit':
    case 'file_write':
      return t.editingFiles
    case 'command':
      return t.runningACommand
    case 'web':
      return t.searchingTheWeb
    case 'subagent':
      return t.checkingAgents
    case 'todo':
      return t.planning
    default:
      return t.working
  }
}

/** The line under the last bubble, for the stage that the timeline's own working line is at. */
export function dogStatusLabel(stage: WorkingRow['stage'], runningTool: TranscriptToolEntry | undefined): string {
  if (stage === 'tool') return runningTool ? dogStepLabel(runningTool) : t.working
  if (stage === 'responding') return t.typing
  return t.thinking
}

/** One piece of his turn, in the order that it happened: words he said, or a card that he showed the person. */
export type DogReplyPart = { kind: 'text'; key: string; text: string } | { kind: 'card'; tool: TranscriptToolEntry }

/**
 * His turn as the thread draws it: what he said between his steps, each card
 * that he showed the person where he showed it, and what he said last. Every
 * other step is left out, with the thinking around it.
 */
export function dogReplyParts(entry: AssistantEntry, tools: readonly TranscriptToolEntry[]): DogReplyPart[] {
  const before = new Map<string, string[]>()
  for (const part of entry.intermediateText ?? []) {
    if (part.text.trim()) before.set(part.beforeToolUseId, [...(before.get(part.beforeToolUseId) ?? []), part.text])
  }
  const parts: DogReplyPart[] = []
  for (const tool of tools) {
    before.get(tool.id)?.forEach((text, index) => parts.push({ kind: 'text', key: `${tool.id}:${index}`, text }))
    if (!tool.subagentLane && transcriptCardOf(tool)) parts.push({ kind: 'card', tool })
  }
  return parts
}

// Whether a turn has anything for the thread: words, a card, a decision, or an
// end that the person should see. A turn that only worked is left out.
function showsInThread(row: AssistantRow): boolean {
  const { entry } = row
  return (
    /\S/u.test(entry.text) ||
    entry.status === 'failed' ||
    entry.status === 'interrupted' ||
    row.decisions.length > 0 ||
    (entry.intermediateText ?? []).some((part) => /\S/u.test(part.text)) ||
    row.tools.some((tool) => !tool.subagentLane && transcriptCardOf(tool) !== null)
  )
}

// The heading that BuildDog puts in front of another agent's message to a
// chat (`headedMessage`, src/main/automation/conversation-chat-tools.ts). Such
// a message carries no origin, so its heading is how it is told apart from
// the person's own.
const AGENT_MESSAGE_HEADING = /^\[Sent by the agent in .* through BuildDog, not by the person\.\]/u

// The working line as relabelled last for each line that the timeline drew, so
// that a token which changes nothing about the line keeps the row that the list
// already drew.
const relabelled = new WeakMap<WorkingRow, WorkingRow>()

/**
 * The timeline's rows as his thread draws them. The person's own messages,
 * his turns that have something to show, decisions with no turn, side
 * questions and a command's output stay. Studio's notes to him (news from the
 * agents that he started, a pull request it watches, a resume after a usage
 * limit), another agent's message, known by the heading that BuildDog puts in
 * front of it, and the dividers for a compaction or a handoff are left out.
 * The working line stays, saying what he is doing now in his own short words.
 */
export function dogThreadRows(rows: readonly ConversationTimelineRow[]): ConversationTimelineRow[] {
  const latestTurn = rows.findLast((row): row is AssistantRow => row.kind === 'assistant')
  return rows.flatMap((row): ConversationTimelineRow[] => {
    switch (row.kind) {
      case 'user':
        return row.entry.origin?.kind === 'studio' || AGENT_MESSAGE_HEADING.test(row.entry.text) ? [] : [row]
      case 'assistant':
        return showsInThread(row) ? [row] : []
      case 'compaction':
      case 'handoff':
        return []
      case 'working': {
        const running = latestTurn?.tools.findLast((tool) => tool.status === 'running')
        const label = dogStatusLabel(row.stage, running)
        if (label === row.label) return [row]
        const kept = relabelled.get(row)
        if (kept?.label === label) return [kept]
        const next = { ...row, label }
        relabelled.set(row, next)
        return [next]
      }
      default:
        return [row]
    }
  })
}
