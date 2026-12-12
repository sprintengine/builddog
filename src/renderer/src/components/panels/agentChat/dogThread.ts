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

/** The kinds of thing that the line under the last bubble can say that he is doing. */
export type DogActivity = Exclude<keyof typeof t, 'longStep'>

/** What kind of step he is running, as the line under the last bubble names it. */
export function dogStepActivity(tool: TranscriptToolEntry): DogActivity {
  const studio = studioToolName(tool)
  if (studio !== null) {
    // A question he drew waits on the person, not on him.
    if (agentSurfaceCall(tool) === 'ask') return 'waitingForYou'
    return /^(agent|conversation|subagent)[._]/u.test(studio) ? 'checkingAgents' : 'checkingBuildDog'
  }
  switch (tool.toolKind ?? inferConversationToolKind(tool.name)) {
    case 'file_read':
    case 'list':
      return 'readingFiles'
    case 'search':
      return 'searchingFiles'
    case 'file_edit':
    case 'file_write':
      return 'editingFiles'
    case 'command':
      return 'runningACommand'
    case 'web':
      return 'searchingTheWeb'
    case 'subagent':
      return 'checkingAgents'
    case 'todo':
      return 'planning'
    default:
      return 'working'
  }
}

/** How long one step runs before the line says that he has been at it for a long time. */
export const DOG_LONG_STEP_MS = 30_000

/**
 * One line from a list, chosen by the step's id, so that the same step always
 * gets the same line however often the thread is drawn again.
 */
export function dogLineFor(lines: readonly string[], stepId: string): string {
  let hash = 0
  for (let index = 0; index < stepId.length; index += 1) hash = (hash * 31 + stepId.charCodeAt(index)) >>> 0
  return lines[hash % lines.length] ?? ''
}

/**
 * What the line under the last bubble says for the step that he is on: its
 * line, and the line that takes its place once the step has run for
 * `DOG_LONG_STEP_MS`, with the moment that happens. Only thinking and a tool
 * that works turn into a long step. A question waits on the person, not on
 * him, and while he types his reply grows in its bubble. A step that has no
 * known start never turns into a long one either.
 */
export type DogStatusLine = { label: string; long?: { label: string; at: number } }

/**
 * The line for the stage that the timeline's working line is at. A running
 * tool is a step of its own, keyed by its id. Thinking and typing are keyed by
 * the turn and by how many steps it had run, so that each stretch between two
 * steps is a step of its own. Thinking counts from the end of the last step,
 * else from the start of the turn.
 *
 * A turn that has only just started has no row of its own until it has
 * words, thinking or a step, so the latest row is still the turn before it.
 * The working line names the turn that runs now (`turnId`, `startedAt`), and
 * in that gap he is thinking at the start of that turn.
 */
export function dogStatusLine(
  stage: WorkingRow['stage'],
  turn: Pick<AssistantRow, 'entry' | 'tools'> | undefined,
  working: Pick<WorkingRow, 'turnId' | 'startedAt'> = {},
): DogStatusLine {
  if (working.turnId !== undefined && working.turnId !== turn?.entry.turnId) {
    const stepId = `${working.turnId}:thinking:0`
    const label = dogLineFor(t.thinking, stepId)
    if (working.startedAt === undefined) return { label }
    return { label, long: { label: dogLineFor(t.longStep, stepId), at: working.startedAt + DOG_LONG_STEP_MS } }
  }
  const running = turn?.tools.findLast((tool) => tool.status === 'running')
  const activity: DogActivity =
    stage === 'tool' ? (running ? dogStepActivity(running) : 'working') : stage === 'responding' ? 'typing' : 'thinking'
  const stepId =
    stage === 'tool' && running ? running.id : `${turn?.entry.turnId ?? ''}:${stage}:${turn?.tools.length ?? 0}`
  const label = dogLineFor(t[activity], stepId)
  if (activity === 'waitingForYou' || activity === 'typing') return { label }
  const since =
    stage === 'tool'
      ? running?.startedAt
      : turn?.entry.status === 'streaming'
        ? Math.max(turn.entry.startedAt ?? 0, ...turn.tools.map((tool) => tool.completedAt ?? 0)) || undefined
        : undefined
  if (since === undefined) return { label }
  return { label, long: { label: dogLineFor(t.longStep, stepId), at: since + DOG_LONG_STEP_MS } }
}

/** The working line as his thread draws it: its line now, and the one that it turns into when the step runs long. */
export type DogWorkingRow = WorkingRow & { long?: DogStatusLine['long'] }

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
const relabelled = new WeakMap<WorkingRow, DogWorkingRow>()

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
        const line = dogStatusLine(row.stage, latestTurn, row)
        const kept = relabelled.get(row)
        if (
          kept &&
          kept.label === line.label &&
          kept.long?.label === line.long?.label &&
          kept.long?.at === line.long?.at
        )
          return [kept]
        const next: DogWorkingRow = { ...row, label: line.label, ...(line.long ? { long: line.long } : {}) }
        relabelled.set(row, next)
        return [next]
      }
      default:
        return [row]
    }
  })
}
