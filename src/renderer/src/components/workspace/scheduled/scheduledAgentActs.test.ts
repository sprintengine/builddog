import { beforeEach, expect, test, vi } from 'vitest'

import type { ScheduledAgentView } from '../../../../../shared/scheduled-agents'
import type { MeshScheduledAgentActionResult } from '../../../../../shared/tailnet-mesh'
import type { RemoteScheduledMachine } from '../sidebar/useRemoteScheduledAgents'

// What a person asks of another machine's schedule: its list is read again
// whatever became of the ask, and a try after a lost answer is the same ask.

const paired = vi.hoisted(() => ({
  answers: [] as unknown[],
  commandIds: [] as string[],
  read: [] as string[],
}))
vi.mock('../../../studio/pairedSchedules', () => ({
  pairedScheduledAgentAction: async (_machine: unknown, _id: string, _action: string, commandId: string) => {
    paired.commandIds.push(commandId)
    return paired.answers.shift()
  },
}))
vi.mock('../sidebar/useRemoteScheduledAgents', () => ({
  refreshRemoteScheduledAgents: (route: string) => paired.read.push(route),
  remoteScheduleActionWords: (action: string, name: string) => `${action} on ${name}`,
}))

const { useToastStore } = await import('../../../store/toastStore')
const { runScheduledAgentNow, toggleScheduledAgentPause } = await import('./scheduledAgentActs')

const machine = { route: 'ssh:m1', connectionId: null, machineName: 'build-box' } as RemoteScheduledMachine
const agent = { id: 'sa-1', prompt: 'Triage the build' } as ScheduledAgentView
const lost: MeshScheduledAgentActionResult = { ok: false, code: 'unavailable', message: 'Late.', unanswered: true }
const refused: MeshScheduledAgentActionResult = { ok: false, code: 'invalid_params', message: 'The folder is gone.' }
const done: MeshScheduledAgentActionResult = { ok: true, id: 'sa-1', action: 'run' }

const tryAgain = async () => {
  const toast = useToastStore.getState().toasts.at(-1)
  useToastStore.setState({ toasts: [] })
  toast?.actions?.find((action) => action.label === 'Try again')?.run()
  await vi.waitFor(() => expect(paired.answers).toEqual([]))
}

beforeEach(() => {
  Object.assign(paired, { answers: [], commandIds: [], read: [] })
  useToastStore.setState({ toasts: [] })
})

test('a Run now whose answer was lost is tried again as the same run', async () => {
  paired.answers = [lost, done]
  expect(await runScheduledAgentNow(machine, agent)).toBe(false)
  await tryAgain()
  expect(paired.commandIds).toHaveLength(2)
  expect(paired.commandIds[1]).toBe(paired.commandIds[0])
})

test('a refusal is final for its command, so the next try is a new one', async () => {
  paired.answers = [refused, done]
  await runScheduledAgentNow(machine, agent)
  await tryAgain()
  expect(paired.commandIds[1]).not.toBe(paired.commandIds[0])
})

test('the machine’s list is read again after a lost answer, and after the try that follows', async () => {
  paired.answers = [lost, done]
  await toggleScheduledAgentPause(machine, agent)
  expect(paired.read).toEqual(['ssh:m1'])
  await tryAgain()
  await vi.waitFor(() => expect(paired.read).toEqual(['ssh:m1', 'ssh:m1']))
})
