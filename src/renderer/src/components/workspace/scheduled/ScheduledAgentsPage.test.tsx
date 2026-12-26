// @vitest-environment jsdom
import assert from 'node:assert/strict'

import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, test, vi } from 'vitest'

import type { ScheduledAgentView } from '../../../../../shared/scheduled-agents'

// The page of every scheduled agent: each one's next run, how its last run
// went, and what a person can do to it.

vi.mock('../../../studio/schedules', async () => ({
  schedulesApi: (await import('../../../studio/schedules.double')).schedulesDouble,
}))

const { schedulesDouble } = await import('../../../studio/schedules.double')
const { resetScheduledAgentsStoreForTests } = await import('../../../store/scheduledAgentsStore')
const { useToastStore } = await import('../../../store/toastStore')
const { ConfirmActionHost } = await import('../../actions/confirmAction')
const { ScheduledAgentsOpenersContext } = await import('./scheduledAgentsPlace')
const { default: ScheduledAgentsPage } = await import('./ScheduledAgentsPage')

const HOUR = 3_600_000
const agentOf = (id: string, more: Partial<ScheduledAgentView> = {}): ScheduledAgentView =>
  ({
    id,
    prompt: `Do ${id}`,
    schedule: { cron: '0 9 * * 1-5', timezone: 'UTC' },
    folderPath: '/Users/dev/parser-kit',
    hostId: null,
    cli: 'opencode',
    cliModel: null,
    permissionPreset: null,
    skills: [],
    mcpServers: [],
    worktree: null,
    createdAt: 1,
    updatedAt: 1,
    lastRun: null,
    lastFailureSeenAt: null,
    nextRunAt: Date.now() + 5 * HOUR,
    ...more,
  }) as ScheduledAgentView

let root: Root
let host: HTMLElement
const opened: unknown[] = []

async function show(agents: ScheduledAgentView[]): Promise<void> {
  schedulesDouble.listScheduledAgents = async () => agents
  schedulesDouble.getScheduledAgentsPause = async () => null
  await act(async () =>
    root.render(
      <ScheduledAgentsOpenersContext.Provider
        value={{ openAgent: (ref) => opened.push(ref), openChat: () => {}, newAgent: () => opened.push('new') }}
      >
        <ScheduledAgentsPage />
        <ConfirmActionHost />
      </ScheduledAgentsOpenersContext.Provider>,
    ),
  )
  await act(async () => {})
}
const button = (name: string, within: ParentNode = document): HTMLElement => {
  const found = [...within.querySelectorAll<HTMLElement>('button,[role="menuitem"]')].find(
    (each) => (each.getAttribute('aria-label') ?? each.textContent)?.trim() === name,
  )
  assert.ok(found, `no button ${name}`)
  return found
}
const press = async (name: string, within?: ParentNode): Promise<void> => {
  await act(async () => button(name, within).click())
  await act(async () => {})
}

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
  opened.length = 0
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  resetScheduledAgentsStoreForTests()
})

test('each agent says when it runs next, and why its last run did not start', async () => {
  await show([
    agentOf('triage'),
    agentOf('release', { lastRun: { ok: false, at: Date.now() - 2 * HOUR, message: 'The project folder is gone.' } }),
    agentOf('notes', { pausedAt: Date.now() }),
  ])
  const [triage, release, notes] = [...host.querySelectorAll('li')].map((row) => row.textContent ?? '')
  assert.match(triage!, /Weekdays at/)
  assert.match(triage!, /Next run in 5h/)
  assert.match(triage!, /Hasn’t run yet/)
  assert.match(release!, /didn’t start, 2h ago: The project folder is gone\./)
  assert.match(notes!, /Paused since/)
  assert.doesNotMatch(notes!, /Next run/)
  await press('Do triage')
  assert.deepEqual(opened, [{ route: null, id: 'triage' }])
})

test('a schedule is deleted only on a yes, and a refusal is said in the question', async () => {
  const asked: string[] = []
  schedulesDouble.removeScheduledAgent = async (id: string) => {
    asked.push(id)
    return { ok: false as const, message: 'It is being saved.' }
  }
  await show([agentOf('triage')])
  await press('More for Do triage')
  await press('Delete schedule…')
  assert.deepEqual(asked, [])
  const dialog = document.querySelector('[role="dialog"][aria-modal="true"], [role="dialog"]')!
  assert.match(dialog.textContent!, /you can’t undo this\. The chats it started are kept\./)
  await press('Delete schedule', dialog)
  assert.deepEqual(asked, ['triage'])
  assert.match(document.body.textContent!, /It is being saved\./)
  schedulesDouble.removeScheduledAgent = async () => ({ ok: true as const })
  await press('Try again', dialog)
  assert.equal(useToastStore.getState().toasts.at(-1)?.title, 'Schedule deleted')
})

test('with none, the page says what one is and makes one', async () => {
  await show([])
  assert.match(host.textContent!, /No scheduled agents yet/)
  await press('New scheduled agent')
  assert.deepEqual(opened, ['new'])
})
