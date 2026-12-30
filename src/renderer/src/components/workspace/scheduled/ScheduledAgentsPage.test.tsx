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

const window_ = vi.hoisted(() => ({ managed: null as unknown }))
vi.mock('../../../studio/managedPolicy', async (original) => ({
  ...(await original<object>()),
  useManagedPolicy: () => window_.managed,
}))
// The other machines: their schedules as the Scheduled section holds them, and the chats that each lists.
const others = vi.hoisted(() => ({
  machines: [] as unknown[],
  listed: [] as unknown[],
  settled: [] as unknown[],
  asked: [] as unknown[],
  readAgain: [] as string[],
}))
vi.mock('../sidebar/useRemoteScheduledAgents', async (original) => ({
  ...(await original<object>()),
  useRemoteScheduledMachines: () => others.machines,
  refreshRemoteScheduledAgents: (route: string) => void others.readAgain.push(route),
}))
vi.mock('../otherMachines/useEnvironmentChatRows', () => ({
  useEnvironmentChatRows: (settled = false) => (settled ? others.settled : others.listed),
}))
vi.mock('../../../studio/pairedSchedules', async (original) => ({
  ...(await original<object>()),
  pairedScheduledAgentAction: async (machine: unknown, id: string, action: string) => {
    others.asked.push([machine, id, action])
    return { ok: true }
  },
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
        value={{
          openAgent: (ref) => opened.push(ref),
          openChat: () => {},
          openChatThere: (chat) => opened.push(chat),
          newAgent: () => opened.push('new'),
        }}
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
  window_.managed = null
  Object.assign(others, { machines: [], listed: [], settled: [], asked: [], readAgain: [] })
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

const ROUTE = 'ssh:build-box'
const onBuildBox = (agents: ScheduledAgentView[]) => ({
  route: ROUTE,
  connectionId: null,
  machineName: 'build-box',
  machine: { kind: 'ssh', name: 'build-box' },
  agents,
  pausedAll: null,
  operable: true,
  turnedOff: false,
})
const chatThere = (chatId: string) => ({
  route: ROUTE,
  environmentId: 'env-build-box',
  machineName: 'build-box',
  title: 'Nightly',
  workspaceId: chatId,
  workspaceRoot: '/home/dev/parser-kit',
  repository: null,
  agents: [],
})

test('a run on another machine opens its chat there, a settled one too, while that machine lists it', async () => {
  const ran = (id: string, chatId: string) =>
    agentOf(id, { lastRun: { ok: true, at: Date.now() - HOUR, workspaceId: chatId } as ScheduledAgentView['lastRun'] })
  others.machines = [onBuildBox([ran('nightly', 'chat-1'), ran('weekly', 'chat-2'), ran('gone', 'chat-3')])]
  others.listed = [chatThere('chat-1')]
  others.settled = [chatThere('chat-2')]
  await show([])
  const [nightly, weekly, gone] = [...host.querySelectorAll('li')]
  const name = 'Open its chat'
  await press(name, nightly)
  await press(name, weekly)
  assert.deepEqual(
    opened.map((chat) => [(chat as { route: string }).route, (chat as { chatId: string }).chatId]),
    [
      [ROUTE, 'chat-1'],
      [ROUTE, 'chat-2'],
    ],
  )
  assert.doesNotMatch(gone!.textContent!, /Open its chat/)
})

test('what is done to a schedule on another machine reads that machine again', async () => {
  others.machines = [onBuildBox([agentOf('nightly')])]
  await show([])
  await press('Run now: Do nightly')
  assert.deepEqual(others.asked, [[{ route: ROUTE, name: 'build-box' }, 'nightly', 'run']])
  assert.deepEqual(others.readAgain, [ROUTE])
})

test('where a policy lets nothing run at a set time, its schedules say so and can be deleted, and no other machine’s changes', async () => {
  const waiting = 'On this machine, Acme doesn’t let agents start work at a set time'
  window_.managed = {
    policy: { version: 1, organization: 'Acme', limits: { schedules: { enabled: false } } },
    organization: 'Acme',
    supportUrl: null,
  }
  others.machines = [onBuildBox([agentOf('nightly')])]
  await show([agentOf('triage', { waiting, nextRunAt: null }), agentOf('notes', { waiting, pausedAt: Date.now() })])
  const [triage, , nightly] = [...host.querySelectorAll('li')]
  assert.match(triage!.textContent!, new RegExp(waiting))
  const named = (within: Element) => [...within.querySelectorAll('button')].map((each) => each.textContent)
  assert.ok(!named(triage!).includes('Run now'))
  assert.ok(named(nightly!).includes('Run now'))
  assert.ok(!named(host).includes('New scheduled agent'))
  const menu = async (name: string) => {
    await press(name)
    const items = [...document.querySelectorAll('[role="menuitem"]')].map((item) => item.textContent)
    await press(name)
    return items
  }
  assert.deepEqual(await menu('More for Do triage'), ['Edit', 'Pause', 'Delete schedule…'])
  assert.deepEqual(await menu('More for Do notes'), ['Edit', 'Delete schedule…'])

  // The other way around: that machine's policy, and none here.
  window_.managed = null
  others.machines = [{ ...onBuildBox([agentOf('nightly', { waiting })]), turnedOff: true }]
  await show([agentOf('triage')])
  const rows = [...host.querySelectorAll('li')]
  const [here, there] = [rows[0], rows.at(-1)]
  assert.ok(named(here!).includes('Run now'))
  assert.ok(!named(there!).includes('Run now'))
})
