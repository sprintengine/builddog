import type { StudioPlacesMethodMap } from '../../../packages/studio-protocol/src/public'
import { copy } from '../../shared/copy'
import type { SharedPlacesService } from '../places/shared-places-service'
import { familyOf, refuse, type FamilyHandlers, type KeepAnswer } from './studio-rpc-answers'

// The router's answers to `places.*` (shared-places-service.ts keeps the
// list, introductions.ts decides an introduction). The router has held each
// method to the owner's own connection: a desktop's window, an owner's browser
// tab, and a paired device that holds `machine:operate`. An introduction is
// carried out
// once per command id, so a retry is answered with the first device and never
// mints a second.

export function createStudioSharedPlacesHandlers(
  /** The shared list on this machine; without it, or its introductions, what needs them is answered `unavailable`. */
  places: Pick<SharedPlacesService, 'list' | 'introductions' | 'record' | 'revokes'> | undefined,
  kept: KeepAnswer,
): FamilyHandlers<StudioPlacesMethodMap> {
  const notServed = () => refuse('unavailable', copy.server.sharedPlaces.notServed)
  const { read, command } = familyOf(() => places, kept, notServed)
  const introductions = familyOf(() => places?.introductions, kept, notServed)
  return {
    'places.list': () => read('places.list', (shared) => shared.list()),
    'places.introduce': ({ commandId, placeId }, asking) =>
      introductions.change('places.introduce', asking, commandId, (made) => made.introduce(asking.grant, placeId)),
    'places.admit': ({ commandId, deviceName, node }, asking) =>
      introductions.change('places.admit', asking, commandId, async (made) =>
        made.admit(asking.grant, { deviceName, node }),
      ),
    'places.record': ({ commandId, kind, id, at }, asking) =>
      command('places.record', asking, commandId, (shared) => {
        // A window or an owner's browser tab is the owner acting here, so the
        // other machines are told; a paired machine telling this one is not.
        const spread = !asking.grant.clientId.startsWith('tailnet:')
        return shared.record(kind, id, { spread, at })
      }),
    'places.revokes': () => read('places.revokes', (shared) => ({ revokes: shared.revokes() })),
  }
}
