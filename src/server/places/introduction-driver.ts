import { randomUUID } from 'node:crypto'
import { StudioError } from '../../../packages/client-runtime/src/public'
import {
  readPlaceIntroduction,
  STUDIO_SHARED_PLACES_CAPABILITY,
  type EnvironmentId,
  type MeshConnection,
  type PlaceIntroduction,
  type SharedPlaces,
} from '../../../packages/studio-protocol/src/public'
import { sharedPlacesOf } from '../../shared/shared-places'
import { canIntroduceThrough, type IntroductionMesh } from './introductions'

// The background half of introductions, on the device that wants to reach a
// machine (the rules are at the top of `places.ts`). When the shared list
// names a machine on the tailnet that this one has no pairing with, it asks a
// machine that listed it, and that it is paired with as the owner, to
// introduce it. The pairing that comes back is kept in the mesh like any
// other, so the machine becomes a place here with a working route.
//
// It stays quiet. Nothing is asked while nothing changes: a pass runs at the
// start, when the list changes, and when a paired machine is reached (the
// start, a wake, the five-minute check). Passes run one at a time. A place
// that was asked about and refused is not asked about again until the list
// changes. A place whose introducer was away is asked again when a machine is
// next reached. A machine that the person removed on this device
// (removed-places.ts) is never asked about.

export type IntroductionDriverMesh = IntroductionMesh & {
  adoptIntroduction(introduction: PlaceIntroduction): MeshConnection | null
  forget(connectionId: string): unknown
  onMachineReached(listener: (connectionId: string) => void): () => void
}

export type IntroductionDriver = {
  /** One pass now, or after the one that runs. Resolves once no pass is waiting. */
  run(): Promise<void>
  start(): void
  stop(): void
}

type Outcome = { kind: 'introduced'; introduction: PlaceIntroduction } | { kind: 'away' } | { kind: 'refused' }

export function createIntroductionDriver(options: {
  /** This machine's environment id: its own place is never asked about. */
  environmentId: () => EnvironmentId
  places: { list(): SharedPlaces; onChanged(listener: () => void): () => void }
  /** The paired machines; null where this BuildDog drives none. */
  mesh: () => IntroductionDriverMesh | null
  /** The environment ids of the machines that the person removed on this device. */
  removed?: () => Promise<ReadonlySet<string>>
  log?: (message: string) => void
}): IntroductionDriver {
  // Each place that was asked about and not introduced: the list as it was
  // then, and whether every machine asked was away.
  const failures = new Map<string, { fingerprint: string; away: boolean }>()
  let running: Promise<void> | null = null
  let again = false
  let unsubscribe: Array<() => void> = []

  async function ask(mesh: IntroductionDriverMesh, through: MeshConnection, placeId: EnvironmentId): Promise<Outcome> {
    try {
      return await mesh.askStudio(through.id, async (client): Promise<Outcome> => {
        if (!client.supports(STUDIO_SHARED_PLACES_CAPABILITY)) return { kind: 'refused' }
        try {
          const answer: unknown = await client.request('places.introduce', { commandId: randomUUID(), placeId })
          const introduction = readPlaceIntroduction(answer, placeId)
          return introduction ? { kind: 'introduced', introduction } : { kind: 'refused' }
        } catch (error) {
          if (!(error instanceof StudioError)) throw error
          options.log?.(`${through.machineName} did not introduce this machine: ${error.message}`)
          return error.code === 'unavailable' ? { kind: 'away' } : { kind: 'refused' }
        }
      })
    } catch (error) {
      options.log?.(`Could not ask ${through.machineName} for an introduction: ${message(error)}`)
      return { kind: 'away' }
    }
  }

  /** Keep the pairing, and check that the machine it reaches is the place that was asked about. */
  async function adopt(mesh: IntroductionDriverMesh, introduction: PlaceIntroduction): Promise<boolean> {
    const connection = mesh.adoptIntroduction(introduction)
    if (!connection) return false
    try {
      const answeredAs = await mesh.askStudio(connection.id, async (client) => client.welcome.environment.id)
      if (answeredAs !== introduction.placeId) {
        options.log?.(`${introduction.machineName} answered as another BuildDog than it was introduced as.`)
        mesh.forget(connection.id)
        return false
      }
    } catch {
      // Away just now: the pairing stands, and the machine is checked when it is next reached.
    }
    return true
  }

  async function pass(): Promise<void> {
    const mesh = options.mesh()
    if (!mesh) return
    const removed = (await options.removed?.()) ?? new Set<string>()
    const shared = options.places.list()
    const fingerprint = JSON.stringify(shared)
    const self = options.environmentId()
    for (const place of sharedPlacesOf(shared)) {
      if (place.kind !== 'tailnet' || place.id === self || removed.has(place.id)) continue
      const connections = mesh.listConnections()
      if (
        connections.some((connection) => connection.environmentId === place.id || connection.endpoint === place.tailnet)
      )
        continue
      if (failures.get(place.id)?.fingerprint === fingerprint) continue
      // Every machine that listed the place and that this one may ask.
      const introducers = shared.lists
        .filter((list) => list.places.some((entry) => entry.id === place.id))
        .map((list) => connections.find((connection) => connection.environmentId === list.addedBy))
        .filter((connection): connection is MeshConnection => !!connection && canIntroduceThrough(connection))
      if (introducers.length === 0) continue
      let away = true
      let introduced = false
      for (const through of introducers) {
        const outcome = await ask(mesh, through, place.id)
        if (outcome.kind === 'introduced' && (await adopt(mesh, outcome.introduction))) {
          introduced = true
          break
        }
        if (outcome.kind !== 'away') away = false
      }
      if (introduced) failures.delete(place.id)
      else failures.set(place.id, { fingerprint, away })
    }
  }

  function run(): Promise<void> {
    if (running) {
      again = true
      return running
    }
    running = (async () => {
      do {
        again = false
        try {
          await pass()
        } catch (error) {
          options.log?.(`The introductions could not run: ${message(error)}`)
        }
      } while (again)
    })().finally(() => {
      running = null
    })
    return running
  }

  return {
    run,
    start() {
      if (unsubscribe.length > 0) return
      unsubscribe.push(options.places.onChanged(() => void run()))
      const mesh = options.mesh()
      if (mesh)
        unsubscribe.push(
          mesh.onMachineReached(() => {
            // A machine answering is when an introducer that was away may answer too.
            for (const [placeId, failure] of failures) if (failure.away) failures.delete(placeId)
            void run()
          }),
        )
      void run()
    },
    stop() {
      for (const stop of unsubscribe) stop()
      unsubscribe = []
    },
  }
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
