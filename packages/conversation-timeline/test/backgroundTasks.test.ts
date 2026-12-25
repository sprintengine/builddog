import { test } from 'vitest'
import assert from 'node:assert/strict'
import type { ConversationBackgroundTask } from '../src/protocol.js'
import { backgroundTasksWakeAgent, readBackgroundTasks } from '../src/backgroundTasks.js'

const monitor: ConversationBackgroundTask = { taskId: 'task_mon', kind: 'monitor', description: 'CI checks' }
const server: ConversationBackgroundTask = { taskId: 'task_dev', kind: 'command', description: 'npm run dev' }
const workflow: ConversationBackgroundTask = { taskId: 'task_flow', kind: 'task', description: 'Review the diff' }

test('a monitor or a task wakes the agent; a command, or a monitor with no deadline, does not', () => {
  assert.equal(backgroundTasksWakeAgent([monitor]), true)
  assert.equal(backgroundTasksWakeAgent([workflow]), true)
  assert.equal(backgroundTasksWakeAgent([server]), false)
  assert.equal(backgroundTasksWakeAgent([{ ...monitor, persistent: true }]), false)
  assert.equal(backgroundTasksWakeAgent([server, monitor]), true)
  assert.equal(backgroundTasksWakeAgent(undefined), false)
})

test('a scheduled run is listed with when it runs, and leaves the chat at rest until then', () => {
  const run: ConversationBackgroundTask = {
    taskId: 'a9bf32ce',
    kind: 'scheduled',
    description: 'Check the build',
    nextRunAt: 1797968460000,
  }
  assert.deepEqual(readBackgroundTasks({ backgroundTasks: [run] }), [run])
  assert.equal(backgroundTasksWakeAgent([run]), false)
})
