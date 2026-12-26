import { JSDOM } from 'jsdom'
import { expect, test, vi } from 'vitest'

import type { EnvironmentEntry } from '../../../../../shared/environments'

// The slow re-read of other machines' schedules runs only while the window can
// be seen. A window that comes back into sight reads every machine again at
// once, and the re-read carries on from there.

const visibility = vi.hoisted(() => ({ visible: true, listeners: new Set<() => void>() }))
const reads = vi.hoisted(() => ({ routes: [] as string[] }))

vi.mock('../../../utils/windowActivity', async () => {
  const { useSyncExternalStore } = await import('react')
  return {
    useWindowPageVisible: () =>
      useSyncExternalStore(
        (listener) => {
          visibility.listeners.add(listener)
          return () => visibility.listeners.delete(listener)
        },
        () => visibility.visible,
      ),
  }
})
vi.mock('../../../studio/environmentStudio', () => ({
  environmentStudioAvailable: () => true,
  pairedConnectionOf: () => null,
}))
vi.mock('../../../studio/pairedSchedules', () => ({
  pairedScheduledAgents: async (target: { route: string }) => {
    reads.routes.push(target.route)
    return { ok: true, agents: [], pausedAll: null, operate: true }
  },
  scheduledAgentsOf: () => ({ agents: [], pausedAll: null }),
}))
vi.mock('../../panels/agentChat/environmentChat', () => ({
  environmentConversationTransport: () => ({ services: {} }),
}))
vi.mock('../../../../../../packages/client-runtime/src/environments/environmentStatus', () => ({
  environmentStatus: () => ({ kind: 'ready' }),
}))
vi.mock('../../../../../shared/environments', () => ({
  environmentRouteOf: (entry: { route: string }) => entry.route,
}))

test('the re-read pauses while the window is hidden and reads again when it comes back', async () => {
  vi.useFakeTimers()
  const dom = new JSDOM('<!doctype html><body></body>', { url: 'http://localhost', pretendToBeVisual: true })
  // The hook's timer is the window's; the fake clock drives it.
  Object.assign(dom.window, { setInterval, clearInterval })
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    IS_REACT_ACT_ENVIRONMENT: true,
  })
  try {
    const { act, createElement } = await import('react')
    const { createRoot } = await import('react-dom/client')
    const { refreshRemoteScheduledAgents, useRemoteScheduledAgents } = await import('./useRemoteScheduledAgents')
    const environments = [{ route: 'ssh:build-box', displayName: 'build-box' }] as unknown as EnvironmentEntry[]
    function Probe(): null {
      useRemoteScheduledAgents({ enabled: true, environments })
      return null
    }
    const setVisible = async (visible: boolean): Promise<void> => {
      await act(async () => {
        visibility.visible = visible
        for (const listener of [...visibility.listeners]) listener()
      })
    }
    const minutes = async (count: number): Promise<void> => {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(count * 60_000)
      })
    }

    const root = createRoot(document.createElement('div'))
    await act(async () => root.render(createElement(Probe)))
    expect(reads.routes).toEqual(['ssh:build-box'])
    await minutes(2)
    expect(reads.routes).toHaveLength(2)

    await setVisible(false)
    await minutes(10)
    expect(reads.routes).toHaveLength(2)

    await setVisible(true)
    expect(reads.routes).toHaveLength(3)
    await minutes(2)
    expect(reads.routes).toHaveLength(4)

    // An act on one of its schedules, from this list or from the page of them all, reads it at once.
    await act(async () => refreshRemoteScheduledAgents('ssh:build-box'))
    expect(reads.routes).toHaveLength(5)

    await act(async () => root.unmount())
  } finally {
    vi.useRealTimers()
    for (const key of ['window', 'document', 'IS_REACT_ACT_ENVIRONMENT'])
      delete (globalThis as Record<string, unknown>)[key]
    dom.window.close()
  }
})
