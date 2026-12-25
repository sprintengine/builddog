// The background work a session's process still runs after its turn ended,
// as `session_updated` reports it (`backgroundTasks`). Shared by the runtime,
// which keeps the process alive and the chat working while it runs, and the
// chat view, which names what the agent is waiting on.

import type { ConversationBackgroundTask, ConversationBackgroundTaskKind } from './protocol.js'
import { asRecord } from './records.js'

const KINDS = new Set<ConversationBackgroundTaskKind>(['command', 'monitor', 'task', 'scheduled'])

/**
 * The list a `session_updated` payload carries, or undefined when it carries
 * none: an absent list leaves the one already known in place, and an empty
 * one says nothing runs any more. Malformed entries are left out.
 */
export function readBackgroundTasks(payload: unknown): ConversationBackgroundTask[] | undefined {
  const list = asRecord(payload)?.backgroundTasks
  if (!Array.isArray(list)) return undefined
  const tasks: ConversationBackgroundTask[] = []
  for (const value of list) {
    const record = asRecord(value)
    if (!record || typeof record.taskId !== 'string' || !record.taskId) continue
    if (!KINDS.has(record.kind as ConversationBackgroundTaskKind)) continue
    tasks.push({
      taskId: record.taskId,
      kind: record.kind as ConversationBackgroundTaskKind,
      ...(typeof record.description === 'string' && record.description.trim()
        ? { description: record.description.trim() }
        : {}),
      ...(record.persistent === true ? { persistent: true } : {}),
      ...(typeof record.toolUseId === 'string' && record.toolUseId ? { toolUseId: record.toolUseId } : {}),
      ...(typeof record.nextRunAt === 'number' && Number.isFinite(record.nextRunAt)
        ? { nextRunAt: record.nextRunAt }
        : {}),
    })
  }
  return tasks
}

/**
 * Whether one of these will wake the agent, so the chat is not done yet: a
 * monitor with a deadline, or a task the agent is told about when it ends. A
 * command does not (the agent left a dev server running and finished), and
 * neither does a monitor with no deadline, which would hold the chat working
 * for as long as the process lived. A scheduled run opens a turn when its time
 * comes, and until then the chat rests.
 */
export function backgroundTasksWakeAgent(tasks: readonly ConversationBackgroundTask[] | undefined): boolean {
  return (tasks ?? []).some((task) => task.kind === 'task' || (task.kind === 'monitor' && !task.persistent))
}
