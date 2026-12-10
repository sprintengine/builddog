import { expect, test, vi } from 'vitest'

import type { WindowActivity, WindowActivityState } from '../../utils/windowActivity'

// A paired chat's changes are followed only while this window can be seen: the
// machine reads its checkout every couple of seconds for as long as anyone
// follows. The viewer keeps its last reading while hidden, and follows again,
// and so hears how the checkout stands now, when the window comes back.

const follows = vi.hoisted(() => ({
  open: 0,
  started: 0,
  push: null as ((frame: { changes: null; revision: string }) => void) | null,
}))

vi.mock('../../studio/environmentStudio', () => ({
  pairedTarget: (pairing: { id: string; machineName: string }) => ({ route: pairing.id, name: pairing.machineName }),
  environmentRefusal: () => ({ message: 'refused' }),
  withEnvironmentStudio: async () => undefined,
}))
vi.mock('../panels/agentChat/environmentChat', () => ({
  environmentConversationTransport: () => ({
    services: {
      followPush: (options: { onPayload: (frame: { changes: null; revision: string }) => void }) => {
        follows.open += 1
        follows.started += 1
        follows.push = options.onPayload
        return () => {
          follows.open -= 1
          follows.push = null
        }
      },
    },
  }),
}))

function fakeActivity(): WindowActivity & { set(visible: boolean): void } {
  let state: WindowActivityState = { visible: true, focused: true }
  const listeners = new Set<(state: WindowActivityState) => void>()
  return {
    get: () => state,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    dispose: () => listeners.clear(),
    set(visible) {
      state = { visible, focused: visible }
      for (const listener of [...listeners]) listener(state)
    },
  }
}

test('a paired diff source stops following while the window is hidden and follows again when it is back', async () => {
  const { createPairedDiffSource } = await import('./diffViewerSource')
  const activity = fakeActivity()
  const source = createPairedDiffSource({
    key: { connectionId: 'pair-1', workspaceId: 'ws-1', agentId: 'agent-1' },
    machineName: 'build-box',
    activity,
  })
  const heard: string[] = []
  const stop = source.watch((reading) => heard.push(reading.state))
  expect(follows.open).toBe(1)
  follows.push?.({ changes: null, revision: 'none' })
  expect(heard).toEqual(['not-git'])

  activity.set(false)
  expect(follows.open).toBe(0)

  // A viewer that opens while the window is hidden is told the last reading, and follows nothing yet.
  const second: string[] = []
  const stopSecond = source.watch((reading) => second.push(reading.state))
  expect(second).toEqual(['not-git'])
  expect(follows.open).toBe(0)

  activity.set(true)
  expect(follows.open).toBe(1)
  expect(follows.started).toBe(2)
  follows.push?.({ changes: null, revision: 'none' })
  expect(heard).toEqual(['not-git', 'not-git'])

  stopSecond()
  stop()
  expect(follows.open).toBe(0)
  // With nobody watching, the window coming and going follows nothing.
  activity.set(false)
  activity.set(true)
  expect(follows.open).toBe(0)
  expect(follows.started).toBe(2)
})
