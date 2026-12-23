import type { StudioClient } from '../../../packages/client-runtime/src/public'
import { isEnvironmentId } from '../../../packages/studio-protocol/src/environment'
import type {
  HomeMachineCandidate,
  HomeMachineChoice,
  HomeMachineItem,
  HomeMachineList,
  HomeMachineReplaced,
  HomeMachineSendAnswer,
  HomeMachineSent,
  HomeMachineState,
} from '../../../packages/studio-protocol/src/public'
import { tailnetDeviceIsOwners } from '../../shared/tailnet'
import { createHomeMachineStore } from './home-store'

// The home machine, on one desktop (docs/design/home-machine.md).

/** A paired machine, as the mesh holds it. */
export type HomeMachinePeer = {
  id: string
  machineName: string
  scopes: readonly string[]
  /** Absent until that machine has said which one it is. */
  environmentId?: string
}

export type HomeMachinePeers = {
  list(): HomeMachinePeer[]
  /** Ask one machine's BuildDog; rejects with the reason it could not. */
  ask<T>(connectionId: string, work: (client: StudioClient) => Promise<T>, timeoutMs?: number): Promise<T>
  /** Hear each machine that the mesh has just found reachable. Returns the unsubscriber. */
  onReached(listener: (connectionId: string) => void): () => void
}

export type HomeMachineServiceOptions = {
  /** BuildDog's data folder: where the choice and the bases are kept. */
  dataDir: () => string
  /** This desktop: the id that its data folder is known by, and its name. */
  self: () => Promise<{ environmentId: string; name: string }>
  peers: () => HomeMachinePeers
  now?: () => number
  log?: (message: string) => void
}

export type HomeMachineService = {
  state(): Promise<HomeMachineState>
  /** Null when the machine is not one of the candidates. */
  choose(environmentId: string): Promise<HomeMachineState | null>
  /** Null when this desktop is the home machine, which always takes part. */
  setTakesPart(takesPart: boolean): Promise<HomeMachineState | null>
  /** Hear another desktop's choice, and answer the later of the two. */
  trade(choice: HomeMachineChoice | null): Promise<HomeMachineChoice | null>
  /** The home machine said that something changed on it. */
  poked(): void
  /** What this machine has. This and the next two are null when it is not the home machine. */
  list(): Promise<HomeMachineList | null>
  read(ids: readonly string[]): Promise<{ home: string; items: HomeMachineItem[] } | null>
  receive(sent: HomeMachineSent): Promise<HomeMachineSendAnswer[] | null>
  onChanged(listener: (state: HomeMachineState) => void): () => void
  onReplaced(listener: (replaced: HomeMachineReplaced) => void): () => void
  start(): void
  stop(): void
}

/** The later of two choices. Two made in the same millisecond are told apart by their ids, the same way on every desktop. */
export function laterChoice(a: HomeMachineChoice | null, b: HomeMachineChoice | null): HomeMachineChoice | null {
  if (!a || !b) return a ?? b
  if (a.chosenAt !== b.chosenAt) return a.chosenAt > b.chosenAt ? a : b
  return a.environmentId >= b.environmentId ? a : b
}

export function createHomeMachineService(options: HomeMachineServiceOptions): HomeMachineService {
  const now = options.now ?? Date.now
  const store = createHomeMachineStore(options.dataDir, options.log)
  const changed = new Set<(state: HomeMachineState) => void>()
  const replaced = new Set<(replaced: HomeMachineReplaced) => void>()

  const candidates = (self: { environmentId: string; name: string }): HomeMachineCandidate[] => {
    const found = new Map<string, HomeMachineCandidate>()
    if (isEnvironmentId(self.environmentId))
      found.set(self.environmentId, { environmentId: self.environmentId, name: self.name, here: true })
    for (const peer of options.peers().list())
      if (isEnvironmentId(peer.environmentId) && tailnetDeviceIsOwners(peer.scopes) && !found.has(peer.environmentId))
        found.set(peer.environmentId, { environmentId: peer.environmentId, name: peer.machineName })
    return [...found.values()]
  }

  const state = async (): Promise<HomeMachineState> => {
    const self = await options.self()
    const { choice, takesPart, lastSyncedAt } = store.read()
    const here = choice?.environmentId === self.environmentId
    return {
      home: choice ? { ...choice, here } : null,
      takesPart: here || takesPart,
      upToDate: here,
      waiting: [],
      lastSyncedAt: here ? null : lastSyncedAt,
      candidates: candidates(self),
    }
  }
  const announce = async (): Promise<HomeMachineState> => {
    const next = await state()
    for (const listener of changed) listener(next)
    return next
  }
  const adopt = async (choice: HomeMachineChoice): Promise<void> => {
    const { environmentId } = await options.self()
    const moved = store.read().choice?.environmentId !== choice.environmentId
    store.write({
      choice,
      ...(moved ? { bases: new Map(), lastSyncedAt: null } : {}),
      ...(choice.environmentId === environmentId ? { takesPart: true } : {}),
    })
  }

  return {
    state,
    async choose(environmentId) {
      const candidate = candidates(await options.self()).find((each) => each.environmentId === environmentId)
      if (!candidate) return null
      const before = store.read().choice
      await adopt({
        environmentId: candidate.environmentId,
        name: candidate.name,
        chosenAt: Math.max(now(), (before?.chosenAt ?? 0) + 1),
      })
      return announce()
    },
    async setTakesPart(takesPart) {
      const { environmentId } = await options.self()
      if (!takesPart && store.read().choice?.environmentId === environmentId) return null
      store.write({ takesPart })
      return announce()
    },
    async trade(choice) {
      const before = store.read().choice
      const later = laterChoice(before, choice)
      if (later && later !== before) {
        await adopt(later)
        await announce()
      }
      return later
    },
    poked: () => undefined,
    list: async () => null,
    read: async () => null,
    receive: async () => null,
    onChanged(listener) {
      changed.add(listener)
      return () => changed.delete(listener)
    },
    onReplaced(listener) {
      replaced.add(listener)
      return () => replaced.delete(listener)
    },
    start: () => undefined,
    stop: () => undefined,
  }
}
