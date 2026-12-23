import type { ConversationBackgroundTask } from '../../shared/conversation-runtime'

/**
 * What Claude scheduled for itself in a chat: a wakeup, a loop or a cron task,
 * as Claude Code lists them to its Stop hook (`session_crons`). They run only
 * while the chat's process does, so the process is kept for them, within
 * limits, because each kept process holds a few hundred megabytes.
 */
export type ClaudeSchedule = {
  id: string
  prompt?: string
  recurring: boolean
  /** When it runs next. Absent from a Claude Code that does not say. */
  nextRunAt?: number
}

export const SCHEDULE_LIMITS = {
  /**
   * The process is kept for a run this near. A wakeup is an hour away at most,
   * and an hourly task can run half an hour late, so both are always in reach.
   */
  nearMs: 2 * 60 * 60 * 1000,
  /** How long after the last message to the chat its process is kept for schedules. */
  keepMs: 24 * 60 * 60 * 1000,
  /** A single run this long past its time did not report back, and is no longer waited for. */
  overdueMs: 10 * 60 * 1000,
}

export function readClaudeSchedules(value: unknown): ClaudeSchedule[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((entry: unknown) => {
    if (typeof entry !== 'object' || entry === null) return []
    const { id, prompt, recurring, next_fire_at: next } = entry as Record<string, unknown>
    if (typeof id !== 'string' || !id) return []
    const words = typeof prompt === 'string' ? prompt.replace(/\s+/g, ' ').trim().slice(0, 200) : ''
    return [
      {
        id,
        ...(words ? { prompt: words } : {}),
        recurring: recurring === true,
        ...(typeof next === 'number' && Number.isFinite(next) ? { nextRunAt: Math.round(next) } : {}),
      },
    ]
  })
}

export type KeptSchedules = {
  /** The ones the process is kept for, as the chat lists them. */
  kept: ConversationBackgroundTask[]
  /** Ids of the ones too far off to keep the process for. */
  far: string[]
  /** The chat has gone without a message for so long that nothing is kept for it. */
  lapsed: boolean
  /** When the answer may change by itself, or null. */
  changesAt: number | null
}

/** Which of a chat's schedules its process is kept for at `now`. */
export function keptSchedules(schedules: readonly ClaudeSchedule[], lastMessageAt: number, now: number): KeptSchedules {
  const lapsesAt = lastMessageAt + SCHEDULE_LIMITS.keepMs
  const pending = schedules.filter(
    ({ recurring, nextRunAt }) => recurring || nextRunAt === undefined || now < nextRunAt + SCHEDULE_LIMITS.overdueMs,
  )
  if (pending.length === 0) return { kept: [], far: [], lapsed: false, changesAt: null }
  if (now >= lapsesAt) return { kept: [], far: [], lapsed: true, changesAt: null }
  const changes = [lapsesAt]
  const kept: ConversationBackgroundTask[] = []
  const far: string[] = []
  for (const { id, prompt, recurring, nextRunAt } of pending) {
    if (nextRunAt !== undefined && nextRunAt - now > SCHEDULE_LIMITS.nearMs) {
      far.push(id)
      changes.push(nextRunAt - SCHEDULE_LIMITS.nearMs)
      continue
    }
    if (!recurring && nextRunAt !== undefined) changes.push(nextRunAt + SCHEDULE_LIMITS.overdueMs)
    kept.push({
      taskId: id,
      kind: 'scheduled',
      ...(prompt ? { description: prompt } : {}),
      ...(nextRunAt !== undefined ? { nextRunAt } : {}),
    })
  }
  return { kept, far, lapsed: false, changesAt: Math.min(...changes) }
}
