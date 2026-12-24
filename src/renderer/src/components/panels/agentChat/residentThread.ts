// A long-lived agent's chat, drawn as a text-message thread between two people
// (owner ruling 2026-12-11): the person's messages and the agent's words are
// bubbles, and none of its work shows. Its steps, its thinking and Studio's
// notes to it are left out, and while it works a single line under the last
// bubble says, in a few words, what it is doing now. What the person has to act
// on stays: a card that it showed them (a surface, a file, a plugin offer), a
// decision, and an error that ended its turn. The owner decided that seeing
// what it really did does not matter here, so nothing here opens its steps.
//
// The rows are the timeline's own (`deriveConversationTimelineRows`), filtered,
// so the list, Find, the minimap and the unread divider read them as they read
// any chat's. `ResidentThreadRow` (residentThreadRow.tsx) draws them.

import { copy } from '../../../../../shared/copy'
import { inferConversationToolKind } from '../../../../../shared/conversation/toolKind'
import type { ConversationTimelineRow } from './conversationTimeline'
import type { TranscriptEntry, TranscriptToolEntry } from './conversationProjection'
import { transcriptCardOf } from './transcriptCards'
import { agentSurfaceCall } from './turnFolds'

const t = copy.panels.agentChat.residentThread

type AssistantRow = Extract<ConversationTimelineRow, { kind: 'assistant' }>
type WorkingRow = Extract<ConversationTimelineRow, { kind: 'working' }>
type AssistantEntry = Extract<TranscriptEntry, { kind: 'assistant' }>

// The BuildDog MCP server's id, as the timeline package spells it out.
const STUDIO_SERVER_ID = 'builddog'

/**
 * A BuildDog MCP tool's own name, under any runtime's spelling of it
 * (`mcp__builddog__agent_launch`, `builddog.agent_launch`,
 * or `agent_launch` with the server named beside it). Null for any other tool.
 */
function studioToolName(tool: Pick<TranscriptToolEntry, 'name' | 'serverName'>): string | null {
  const at = tool.name.lastIndexOf(STUDIO_SERVER_ID)
  if (at >= 0) return tool.name.slice(at + STUDIO_SERVER_ID.length).replace(/^[_.:/]+/u, '')
  return tool.serverName === STUDIO_SERVER_ID ? tool.name : null
}

/** The kinds of thing that the line under the last bubble can say that it is doing. */
export type ResidentActivity = Exclude<keyof typeof t, 'longStep'>

/** What kind of step it is running, as the line under the last bubble names it. */
export function residentStepActivity(tool: TranscriptToolEntry): ResidentActivity {
  const studio = studioToolName(tool)
  if (studio !== null) {
    // A question it drew waits on the person, not on the agent.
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

/** How long one step runs before the line says that it has been at it for a long time. */
export const LONG_STEP_MS = 30_000

/**
 * One line from a list, chosen by the step's id, so that the same step always
 * gets the same line however often the thread is drawn again.
 */
export function residentLineFor(lines: readonly string[], stepId: string): string {
  let hash = 0
  for (let index = 0; index < stepId.length; index += 1) hash = (hash * 31 + stepId.charCodeAt(index)) >>> 0
  return lines[hash % lines.length] ?? ''
}

/**
 * What the line under the last bubble says for the step that it is on: its
 * line, and the line that takes its place once the step has run for
 * `LONG_STEP_MS`, with the moment that happens. Only thinking and a tool
 * that works turn into a long step. A question waits on the person, not on
 * it, and while it types its reply grows in its bubble. A step that has no
 * known start never turns into a long one either.
 */
export type ResidentStatusLine = { label: string; long?: { label: string; at: number } }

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
 * in that gap it is thinking at the start of that turn.
 */
export function residentStatusLine(
  stage: WorkingRow['stage'],
  turn: Pick<AssistantRow, 'entry' | 'tools'> | undefined,
  working: Pick<WorkingRow, 'turnId' | 'startedAt'> = {},
): ResidentStatusLine {
  if (working.turnId !== undefined && working.turnId !== turn?.entry.turnId) {
    const stepId = `${working.turnId}:thinking:0`
    const label = residentLineFor(t.thinking, stepId)
    if (working.startedAt === undefined) return { label }
    return { label, long: { label: residentLineFor(t.longStep, stepId), at: working.startedAt + LONG_STEP_MS } }
  }
  const running = turn?.tools.findLast((tool) => tool.status === 'running')
  const activity: ResidentActivity =
    stage === 'tool'
      ? running
        ? residentStepActivity(running)
        : 'working'
      : stage === 'responding'
        ? 'typing'
        : 'thinking'
  const stepId =
    stage === 'tool' && running ? running.id : `${turn?.entry.turnId ?? ''}:${stage}:${turn?.tools.length ?? 0}`
  const label = residentLineFor(t[activity], stepId)
  if (activity === 'waitingForYou' || activity === 'typing') return { label }
  const since =
    stage === 'tool'
      ? running?.startedAt
      : turn?.entry.status === 'streaming'
        ? Math.max(turn.entry.startedAt ?? 0, ...turn.tools.map((tool) => tool.completedAt ?? 0)) || undefined
        : undefined
  if (since === undefined) return { label }
  return { label, long: { label: residentLineFor(t.longStep, stepId), at: since + LONG_STEP_MS } }
}

/** The working line as its thread draws it: the line now, and the one that it turns into when the step runs long. */
export type ResidentWorkingRow = WorkingRow & { long?: ResidentStatusLine['long'] }

/** One piece of its turn, in the order that it happened: words it said, or a card that it showed the person. */
export type ResidentReplyPart =
  { kind: 'text'; key: string; text: string } | { kind: 'card'; tool: TranscriptToolEntry }

/**
 * Its turn as the thread draws it: what it said between its steps, each card
 * that it showed the person where it showed it, and what it said last. Every
 * other step is left out, with the thinking around it.
 */
export function residentReplyParts(entry: AssistantEntry, tools: readonly TranscriptToolEntry[]): ResidentReplyPart[] {
  const before = new Map<string, string[]>()
  for (const part of entry.intermediateText ?? []) {
    if (part.text.trim()) before.set(part.beforeToolUseId, [...(before.get(part.beforeToolUseId) ?? []), part.text])
  }
  const parts: ResidentReplyPart[] = []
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
const relabelled = new WeakMap<WorkingRow, ResidentWorkingRow>()

/**
 * The timeline's rows as its thread draws them. The person's own messages,
 * its turns that have something to show, decisions with no turn, side
 * questions and a command's output stay. Studio's notes to it (news from the
 * agents that it started, a pull request it watches, a resume after a usage
 * limit), another agent's message, known by the heading that BuildDog puts in
 * front of it, and the dividers for a compaction or a handoff are left out.
 * The working line stays, saying what it is doing now in its own short words.
 */
export function residentThreadRows(rows: readonly ConversationTimelineRow[]): ConversationTimelineRow[] {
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
        const line = residentStatusLine(row.stage, latestTurn, row)
        const kept = relabelled.get(row)
        if (
          kept &&
          kept.label === line.label &&
          kept.long?.label === line.long?.label &&
          kept.long?.at === line.long?.at
        )
          return [kept]
        const next: ResidentWorkingRow = { ...row, label: line.label, ...(line.long ? { long: line.long } : {}) }
        relabelled.set(row, next)
        return [next]
      }
      default:
        return [row]
    }
  })
}
