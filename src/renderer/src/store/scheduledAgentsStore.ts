// The scheduled agents, as every surface in this window reads them: one fetch,
// then the Studio's `schedules.changed` after every change — a write from any window, an
// extension or an agent, and each run's outcome. Main owns the list; this is
// its mirror. Beside it, the same for the pause of every scheduled agent at
// once, and for why none runs though none is paused, which main says with
// every change to the list.

import { useSyncExternalStore } from 'react'

import type { ScheduledAgentView, ScheduledAgentsPause } from '../../../shared/scheduled-agents'
import { schedulesApi } from '../studio/schedules'
import { followPushedState } from './pushedState'

const EMPTY: ScheduledAgentView[] = []
let agents = EMPTY
let pausedAll: ScheduledAgentsPause | null = null
let started = false
const listeners = new Set<() => void>()

function start(): void {
  if (started) return
  started = true
  const tell = () => listeners.forEach((listener) => listener())
  // The Studio's `schedules.list` and `schedules.changed`, over the window's
  // own connection. A window with no Studio hears nothing and lists none.
  followPushedState({
    read: () => schedulesApi.listScheduledAgents(),
    subscribe: (take) => schedulesApi.onScheduledAgentsChanged(take),
    take: (next) => {
      agents = Array.isArray(next) ? next : EMPTY
      tell()
    },
  })
  followPushedState({
    read: () => schedulesApi.getScheduledAgentsPause(),
    subscribe: (take) => schedulesApi.onScheduledAgentsPauseChanged(take),
    take: (next) => {
      pausedAll = next && typeof next.since === 'number' ? next : null
      tell()
    },
  })
}

function subscribe(listener: () => void): () => void {
  start()
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useScheduledAgents(): ScheduledAgentView[] {
  return useSyncExternalStore(subscribe, () => agents)
}

/** Every scheduled agent paused at once, and until when; null when they are not. */
export function useScheduledAgentsPause(): ScheduledAgentsPause | null {
  return useSyncExternalStore(subscribe, () => pausedAll)
}

/** Test seam: forget the mirror and its subscription. */
export function resetScheduledAgentsStoreForTests(): void {
  agents = EMPTY
  pausedAll = null
  started = false
  listeners.clear()
}
