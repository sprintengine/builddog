// The steps of the agent's own checklist, read off one todo write: each write
// is the whole list, and replaces the one before it (`deriveTaskList`).

import { isRecord } from './records.js'

export type TodoStepStatus = 'pending' | 'in_progress' | 'completed'

export type TodoStep = { label: string; status: TodoStepStatus }

export type TodoProgress = {
  steps: TodoStep[]
  completed: number
  total: number
  // The step being worked on — the first in progress, else the next one due,
  // else the last one finished — worded as the agent worded it while running.
  current: string
  // The turn that wrote the list is still running.
  live: boolean
}

// Null for a step the agent dropped. OpenCode marks one `cancelled` and keeps it
// in the list; it is not work left to do, so it is left out rather than read as
// pending, which would keep a list whose other steps are done from finishing.
function readStatus(value: unknown): TodoStepStatus | null {
  const status = typeof value === 'string' ? value.toLowerCase().replace(/[\s-]/gu, '_') : ''
  if (status === 'cancelled' || status === 'canceled') return null
  if (status === 'completed' || status === 'done') return 'completed'
  if (status === 'in_progress' || status === 'inprogress' || status === 'active') return 'in_progress'
  return 'pending'
}

function readText(record: Record<string, unknown>, ...keys: string[]): string {
  for (const key of keys) {
    const value = record[key]
    if (typeof value === 'string' && value.trim()) return value.trim()
  }
  return ''
}

// The list a todo write carries, less the steps the agent cancelled. A provider
// that reports its plan as free text rather than as items has no steps to
// count, so it yields none.
export function readTodoSteps(input: unknown): (TodoStep & { activeLabel?: string })[] {
  const todos = isRecord(input) ? input.todos : undefined
  if (!Array.isArray(todos)) return []
  return todos.flatMap((value) => {
    if (!isRecord(value)) return []
    const label = readText(value, 'content', 'description', 'step', 'title')
    const status = readStatus(value.status)
    if (!label || !status) return []
    const activeLabel = readText(value, 'activeForm')
    return [{ label, status, ...(activeLabel ? { activeLabel } : {}) }]
  })
}
