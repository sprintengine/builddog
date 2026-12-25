import {
  STUDIO_SHARED_PLACES_CAPABILITY,
  type EnvironmentId,
  type SharedPlaceRecordKind,
  type SharedPlaceRevoke,
  type SharedPlaces,
} from '../../../../packages/studio-protocol/src/public'
import { followWindowStudioPush, rereadOnReopen } from './windowStudioPush'
import { windowStudioClient } from './windowStudioClient'
import { randomId } from '../../../shared/random-id'

// The window's way to the shared list of places (`places.list`, and the
// `places.changed` push) on its own server. The Machines tab and the machines
// step of the wizard read it and follow it. A server from before the list
// answers null, and those surfaces show this device's own machines alone.

/** The shared list on the window's server, with that server's environment id; null where it is not served. */
export type WindowSharedPlaces = { shared: SharedPlaces; self: EnvironmentId }

export async function readSharedPlaces(): Promise<WindowSharedPlaces | null> {
  const client = await windowStudioClient()
  if (!client.supports(STUDIO_SHARED_PLACES_CAPABILITY)) return null
  const shared = await client.request('places.list', {})
  return { shared, self: client.welcome.environment.id as EnvironmentId }
}

/**
 * Every change to the list, read again after the window's connection comes
 * back. A read says which server answered as well, so a caller whose first
 * read failed learns it then.
 */
export function followSharedPlaces(deliver: (shared: SharedPlaces, self?: EnvironmentId) => void): () => void {
  return followWindowStudioPush({
    topic: 'places.changed',
    params: {},
    capability: STUDIO_SHARED_PLACES_CAPABILITY,
    onPayload: deliver,
    reread: rereadOnReopen(
      () => readSharedPlaces(),
      (read) => {
        if (read) deliver(read.shared, read.self)
      },
    ),
  })
}

/** The revokes written on the window's server, and which paired machines hold each; empty where it is not served. */
export async function readRevokes(): Promise<SharedPlaceRevoke[]> {
  const client = await windowStudioClient()
  if (!client.supports(STUDIO_SHARED_PLACES_CAPABILITY)) return []
  return (await client.request('places.revokes', {})).revokes
}

/** Write a revoke or a forget on the window's server, which tells the owner's other machines. */
export async function writePlaceRecord(kind: SharedPlaceRecordKind, id: string): Promise<void> {
  const client = await windowStudioClient()
  if (!client.supports(STUDIO_SHARED_PLACES_CAPABILITY)) return
  await client.request('places.record', { commandId: randomId(), kind, id })
}
