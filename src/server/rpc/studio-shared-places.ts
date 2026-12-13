import type {
  StudioGrant,
  StudioHandlerOf,
  StudioPlacesMethod,
  StudioPlacesMethodMap,
} from '../../../packages/studio-protocol/src/public'
import { copy } from '../../shared/copy'
import type { Introductions } from '../places/introductions'
import type { SharedPlacesService } from '../places/shared-places-service'

// The router's answers to `places.*` (shared-places-service.ts keeps the
// list, introductions.ts decides an introduction). The router has held each
// method to the owner's own connection: a desktop's window, an owner's browser
// tab, and a paired device that holds `machine:operate`. An introduction is
// carried out
// once per command id, so a retry is answered with the first device and never
// mints a second.

type Asking = { grant: StudioGrant }

export type StudioSharedPlacesHandlers<A extends Asking = Asking> = {
  readonly [M in StudioPlacesMethod]: StudioHandlerOf<StudioPlacesMethodMap[M], A>
}

type Answer<T, C extends string> = { ok: true; result: T } | { ok: false; error: { code: C; message: string } }

export function createStudioSharedPlacesHandlers<A extends Asking>(options: {
  /** The shared list on this machine; without it, `places.list` is answered `unavailable`. */
  places?: Pick<SharedPlacesService, 'list' | 'record' | 'revokes'>
  /** Introductions on this machine; without them, both halves are answered `unavailable`. */
  introductions?: Introductions
  /** The first answer to a command id, for every retry of it; new work otherwise. */
  kept<R, C extends string>(
    method: StudioPlacesMethod,
    asking: A,
    commandId: string,
    work: () => Promise<Answer<R, C>>,
  ): Promise<Answer<R, C | 'unavailable'>>
}): StudioSharedPlacesHandlers<A> {
  const unserved = { ok: false, error: { code: 'unavailable', message: copy.server.sharedPlaces.notServed } } as const
  const { introductions } = options
  return {
    'places.list': () => {
      if (!options.places) return unserved
      return { ok: true, result: options.places.list() }
    },
    'places.introduce': ({ commandId, placeId }, asking) => {
      if (!introductions) return unserved
      return options.kept('places.introduce', asking, commandId, () => introductions.introduce(asking.grant, placeId))
    },
    'places.admit': ({ commandId, deviceName, node }, asking) => {
      if (!introductions) return unserved
      return options.kept('places.admit', asking, commandId, async () =>
        introductions.admit(asking.grant, { deviceName, node }),
      )
    },
    'places.record': ({ commandId, kind, id, at }, asking) => {
      const places = options.places
      if (!places) return unserved
      // A window or an owner's browser tab is the owner acting here, so the
      // other machines are told; a paired machine telling this one is not.
      const spread = !asking.grant.clientId.startsWith('tailnet:')
      return options.kept('places.record', asking, commandId, async () => ({
        ok: true as const,
        result: await places.record(kind, id, { spread, ...(at !== undefined ? { at } : {}) }),
      }))
    },
    'places.revokes': () => {
      if (!options.places) return unserved
      return { ok: true, result: { revokes: options.places.revokes() } }
    },
  }
}
