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
// list, introductions.ts decides an introduction). Every client may ask for
// the list, and only the owner's own connection is told: a desktop's window,
// an owner's browser tab, and a paired device that holds `machine:operate`.
// Any other is answered with an empty list. An introduction is carried out
// once per command id, so a retry is answered with the first device and never
// mints a second.

type Asking = { grant: StudioGrant }

export type StudioSharedPlacesHandlers<A extends Asking = Asking> = {
  readonly [M in StudioPlacesMethod]: StudioHandlerOf<StudioPlacesMethodMap[M], A>
}

type Answer<T, C extends string> = { ok: true; result: T } | { ok: false; error: { code: C; message: string } }

export function createStudioSharedPlacesHandlers<A extends Asking>(options: {
  /** The shared list on this machine; without it, `places.list` is answered `unavailable`. */
  places?: Pick<SharedPlacesService, 'list'>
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
    'places.list': (_params, { grant }) => {
      if (!options.places) return unserved
      return { ok: true, result: grant.owner ? options.places.list() : { lists: [], records: [] } }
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
  }
}
