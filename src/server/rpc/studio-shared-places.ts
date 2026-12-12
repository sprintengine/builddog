import type {
  StudioGrant,
  StudioHandlerOf,
  StudioPlacesMethod,
  StudioPlacesMethodMap,
} from '../../../packages/studio-protocol/src/public'
import { copy } from '../../shared/copy'
import type { SharedPlacesService } from '../places/shared-places-service'

// The router's answer to `places.list` (shared-places-service.ts keeps the
// list). Every client may ask, and only the owner's own connection is told:
// a desktop's window, an owner's browser tab, and a paired device that holds
// `machine:operate`. Any other is answered with an empty list.

type Asking = { grant: StudioGrant }

export type StudioSharedPlacesHandlers<A extends Asking = Asking> = {
  readonly [M in StudioPlacesMethod]: StudioHandlerOf<StudioPlacesMethodMap[M], A>
}

export function createStudioSharedPlacesHandlers<A extends Asking>(options: {
  /** The shared list on this machine; without it, `places.list` is answered `unavailable`. */
  places?: Pick<SharedPlacesService, 'list'>
}): StudioSharedPlacesHandlers<A> {
  return {
    'places.list': (_params, { grant }) => {
      if (!options.places)
        return { ok: false, error: { code: 'unavailable', message: copy.server.sharedPlaces.notServed } }
      return { ok: true, result: grant.owner ? options.places.list() : { lists: [], records: [] } }
    },
  }
}
