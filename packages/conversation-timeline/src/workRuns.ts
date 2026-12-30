import type { TranscriptEntry, TranscriptToolEntry } from './conversationProjection.js'
import { knowledgePlace } from './knowledgeRuns.js'
import { stepWentWrong } from './stepOutcome.js'
import { isSubagentStart, stepShownToUser } from './turnFolds.js'

// How a turn's work is laid out, for every view that draws a transcript.
// Everything that the agent thought and did between two pieces of its own words
// is one run, which rests as one closed line and opens to the whole of it in
// the order it happened (owner ruling 2026-12-30, which replaces the ruling of
// 2026-11-20 that kept the newest thinking of a working turn open in a box).
// What is never put in a run: the agent's words (owner ruling 2026-11-29), the
// agents it sent off, what it made for the person to look at (2026-10-02), and
// its use of the knowledge base (2026-12-03). A question or an approval that
// waits for the person is not a step, so no run can hold it.

type AssistantEntry = Extract<TranscriptEntry, { kind: 'assistant' }>

/**
 * One stretch of thinking. Its id stays the same when the step that it led to
 * begins and when an earlier part of the turn is loaded, so an opened one stays
 * open and no other opens in its place.
 */
export type WorkThought = {
  id: string
  text: string
  /** Absent while it is still arriving, and where the log did not time it. */
  durationMs?: number
  /** The agent is thinking this now. */
  live?: true
}

export type WorkItem<Step> =
  { kind: 'thought'; id: string; thought: WorkThought } | { kind: 'step'; id: string; step: Step }

/** Words that the agent said between its steps. */
export type WorkWords = { kind: 'words'; id: string; text: string }

/** What an agent thought and did with none of its own words in between. */
export type WorkRun<Step> = { kind: 'run'; id: string; items: WorkItem<Step>[]; steps: Step[] }

export type WorkBlock<Step> =
  | WorkWords
  | WorkRun<Step>
  /** An agent it sent off: a card of its own. */
  | { kind: 'agent'; id: string; step: Step }
  /** A step that stands in view on its own. */
  | { kind: 'apart'; id: string; step: Step }
  /** Reads from the chat's knowledge base, one after another. */
  | { kind: 'reads'; id: string; steps: Step[] }
  /** One search of the knowledge base. */
  | { kind: 'search'; id: string; step: Step }

/** Where a step is drawn. */
export type StepPlace = Exclude<WorkBlock<unknown>['kind'], 'words'>

/** Whether a turn is still working towards its reply, none of which has come yet. */
export function atWork(entry: Pick<AssistantEntry, 'status' | 'text'>): boolean {
  return entry.status === 'streaming' && !entry.text.trim()
}

/** What a turn thought, said and did, in the order it happened, up to its reply. `working` is what `atWork` says of it. */
export function turnWork(
  entry: Pick<
    AssistantEntry,
    | 'turnId'
    | 'startedAt'
    | 'reasoning'
    | 'intermediateText'
    | 'reasoningSegments'
    | 'reasoningDurationMs'
    | 'reasoningLive'
  >,
  tools: readonly TranscriptToolEntry[],
  working: boolean,
): (WorkItem<TranscriptToolEntry> | WorkWords)[] {
  // What led to each step: the thinking, then the words.
  const ledTo = new Map<string, (WorkItem<TranscriptToolEntry> | WorkWords)[]>()
  const leadsTo = (stepId: string, part: WorkItem<TranscriptToolEntry> | WorkWords) => {
    const led = ledTo.get(stepId)
    if (led) led.push(part)
    else ledTo.set(stepId, [part])
  }
  const thought = (place: string, text: string, durationMs: number | undefined, live: boolean) => {
    const id = `thought:${entry.turnId}:${place}`
    return {
      kind: 'thought' as const,
      id,
      thought: {
        id,
        text: text.trimStart(),
        ...(durationMs !== undefined && !live ? { durationMs } : {}),
        ...(live ? { live: true as const } : {}),
      },
    }
  }
  // A thought is named by the step that it came after: there is one thought at
  // most between two steps, and the step is there before the thought is. The
  // first of a turn has none, and is named by the turn's start. Where the start
  // is not loaded, there may be a step before it that is not loaded either, so
  // it is named by the step that it led to, as is one whose step is not here. A
  // name like that ends when the earlier part comes, and no other thought takes it.
  const after = (step: TranscriptToolEntry | undefined, ledToId = '') =>
    step ? `after:${step.id}` : entry.startedAt !== undefined ? 'start' : `before:${ledToId}`
  const places = new Map(tools.map((tool, index) => [tool.id, index]))
  for (const { beforeToolUseId, text, durationMs } of entry.reasoningSegments ?? []) {
    if (!text.trim()) continue
    const index = places.get(beforeToolUseId)
    const place = index === undefined ? `before:${beforeToolUseId}` : after(tools[index - 1], beforeToolUseId)
    leadsTo(beforeToolUseId, thought(place, text, durationMs, false))
  }
  entry.intermediateText?.forEach(({ beforeToolUseId, text }, order) => {
    if (text.trim())
      leadsTo(beforeToolUseId, { kind: 'words', id: `${entry.turnId}:${beforeToolUseId}:${order}`, text })
  })
  const parts: (WorkItem<TranscriptToolEntry> | WorkWords)[] = []
  for (const tool of tools) {
    parts.push(...(ledTo.get(tool.id) ?? []), { kind: 'step', id: tool.id, step: tool })
    ledTo.delete(tool.id)
  }
  // What led to a step that is not on this page is kept, after the steps that are.
  for (const led of ledTo.values()) parts.push(...led)
  // The thinking since the last step, ahead of the reply that it led to.
  if (entry.reasoning.trim())
    parts.push(
      thought(after(tools.at(-1)), entry.reasoning, entry.reasoningDurationMs, working && entry.reasoningLive === true),
    )
  return parts
}

/** Where a step is drawn; `standsApart` is the view's own rule for a step that stays in view. */
export function placeOfWork(
  tool: TranscriptToolEntry,
  standsApart: (tool: TranscriptToolEntry) => boolean = stepStandsApart,
): StepPlace {
  if (tool.subagentLane) return 'agent'
  if (standsApart(tool)) return 'apart'
  // A read that failed or was declined took nothing from the knowledge base.
  const missed = tool.outputStatus === 'declined' || tool.outputStatus === 'stopped' || stepWentWrong(tool)
  const place = knowledgePlace(tool, missed)
  return place === 'steps' ? 'run' : place
}

/**
 * Whether a step stays in view beside the runs: what it shows is for the
 * person, or it started a sub-agent, which its row opens. A start that failed
 * has nothing to open, so it is a step that went wrong.
 */
export function stepStandsApart(tool: TranscriptToolEntry): boolean {
  return stepShownToUser(tool) || (isSubagentStart(tool) && tool.outputStatus !== 'error')
}

/** A turn's work as it is drawn: its runs, and what stands between them. */
export function foldWork<Step>(
  parts: readonly (WorkItem<Step> | WorkWords)[],
  placeOf: (step: Step) => StepPlace,
): WorkBlock<Step>[] {
  const blocks: WorkBlock<Step>[] = []
  for (const part of parts) {
    if (part.kind === 'words') {
      blocks.push(part)
      continue
    }
    const place = part.kind === 'thought' ? 'run' : placeOf(part.step)
    const last = blocks.at(-1)
    if (place === 'run') {
      // Named by what it opens with, which never changes as the run grows.
      const run: WorkRun<Step> =
        last?.kind === 'run' ? last : { kind: 'run', id: `run:${part.id}`, items: [], steps: [] }
      if (run !== last) blocks.push(run)
      run.items.push(part)
      if (part.kind === 'step') run.steps.push(part.step)
    } else if (part.kind === 'step') {
      const { id, step } = part
      if (place !== 'reads') blocks.push({ kind: place, id, step })
      else if (last?.kind === 'reads') last.steps.push(step)
      else blocks.push({ kind: 'reads', id, steps: [step] })
    }
  }
  return blocks
}

/**
 * The run that a turn at work is in now: the last thing in the turn. Null while the turn waits for an agent that it
 * sent off, whose card says so, unless a step of the run is going as well. `agents` holds every agent that the turn
 * may wait for; other steps in it are passed over.
 */
export function workingRunId<Step extends { status?: string }>(
  blocks: readonly WorkBlock<Step>[],
  agents: readonly { subagentLane?: boolean; status: string; agent?: { background?: boolean } }[],
): string | null {
  const last = blocks.at(-1)
  if (last?.kind !== 'run') return null
  if (last.steps.some((step) => step.status === 'running')) return last.id
  const thinking = last.items.at(-1)
  if (thinking?.kind === 'thought' && thinking.thought.live) return last.id
  const waits = agents.some(
    ({ subagentLane, status, agent }) => subagentLane && status === 'running' && !agent?.background,
  )
  return waits ? null : last.id
}

/** How long a run that holds nothing but thinking took; undefined where the log did not time all of it. */
export function thinkingTime(items: readonly WorkItem<unknown>[]): number | undefined {
  let total = 0
  for (const item of items) {
    if (item.kind !== 'thought' || item.thought.durationMs === undefined) return undefined
    total += item.thought.durationMs
  }
  return items.length ? total : undefined
}
