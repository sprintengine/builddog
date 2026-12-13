import type { EnvironmentId } from '../../packages/studio-protocol/src/environment'
import { SHARED_PLACE_KINDS, type SharedPlace, type SharedPlaces } from '../../packages/studio-protocol/src/places'
import { sharedPlacesOf } from './shared-places'
import { tailnetDeviceIsOwners } from './tailnet'
import type { MeshConnection } from './tailnet-mesh'

// How each place in the shared list stands on the device that shows it, for
// the Machines tab and the machines step of the wizard. Pure, so that every
// client works it out the same way.
//
// A place that this device already lists among its machines is `known`: its
// row says how it stands in the words that every other surface uses. The rest
// are the places that this device learned and cannot use yet:
// - a machine on the tailnet waits for its introduction, which runs in the
//   background on this device's server, through a machine that listed it and
//   that this device is paired with as the owner's own. With no such machine,
//   nothing can introduce it, and the person is told to pair;
// - an SSH machine needs this device's own SSH access, which is tried when
//   the person opens it, never in the background;
// - a container is reached through the machine that added it, so it waits on
//   a pairing with that machine. Once that pairing is there, the shell lists
//   the container as a machine, so it is left to that row;
// - a WSL distribution is opened only by the machine that runs it.
// A browser tab reaches only the server that it is on, so every other place
// is one that it cannot open.

/** Why a device cannot open a place. */
export type PlaceUnreachable =
  /** A tailnet machine with no machine here that may introduce it. */
  | 'pair'
  /** A container whose machine this device is not paired with. */
  | 'through'
  /** An SSH machine, on a device that has no SSH. */
  | 'ssh'
  /** A WSL distribution, which only its own machine opens. */
  | 'elsewhere'
  /** Any other machine, from a browser tab. */
  | 'browser'

export type PlaceHere =
  | { kind: 'known' }
  | { kind: 'introducing' }
  | { kind: 'needs-set-up' }
  | { kind: 'cannot-open'; why: PlaceUnreachable }

export type PlaceView = {
  place: SharedPlace
  /** What the machine that added the place is called here; null when it is the server that this device reads. */
  addedBy: string | null
  /** Whether this device knows what the machine that added it is called. */
  addedByKnown: boolean
  here: PlaceHere
}

type Pairing = Pick<MeshConnection, 'environmentId' | 'endpoint' | 'scopes' | 'pairedVia' | 'machineName'>

/** A pairing through which an introduction may be asked: a direct one, as the owner's own (`canIntroduceThrough`). */
function mayIntroduce(pairing: Pairing): boolean {
  return pairing.pairedVia !== 'introduction' && tailnetDeviceIsOwners(pairing.scopes)
}

export function placeViews(input: {
  shared: SharedPlaces
  /** The server that this device reads: its own places are this device's own. */
  self: EnvironmentId | null
  /** Whether this device lists the place among its machines already. */
  known: (id: EnvironmentId) => boolean
  /** This device's pairings with other machines; none in a browser tab. */
  pairings: readonly Pairing[]
  /** A desktop client opens places itself; a browser tab only through its own server. */
  client: 'desktop' | 'browser'
  /** What this device calls a machine, when it has a name for it. */
  nameOf: (id: EnvironmentId) => string | null
}): PlaceView[] {
  const places = sharedPlacesOf(input.shared)
  const listedAs = new Map(places.map((place) => [place.id, place.name]))
  const name = (id: EnvironmentId): string | null =>
    input.nameOf(id) ??
    input.pairings.find((pairing) => pairing.environmentId === id)?.machineName ??
    listedAs.get(id) ??
    null
  const pairedWith = (id: EnvironmentId) => input.pairings.some((pairing) => pairing.environmentId === id)
  return places.flatMap((place): PlaceView[] => {
    if (place.id === input.self) return []
    // A kind that a newer version added is one that this version cannot draw or open.
    if (!(SHARED_PLACE_KINDS as readonly string[]).includes(place.kind)) return []
    const own = place.addedBy === input.self
    const addedBy = own ? null : name(place.addedBy)
    const view = (here: PlaceHere): PlaceView[] => [{ place, addedBy, addedByKnown: own || addedBy !== null, here }]
    if (input.client === 'browser') return view({ kind: 'cannot-open', why: place.kind === 'ssh' ? 'ssh' : 'browser' })
    if (input.known(place.id)) return view({ kind: 'known' })
    switch (place.kind) {
      case 'tailnet': {
        const introducers = input.shared.lists
          .filter((list) => list.places.some((entry) => entry.id === place.id))
          .some((list) =>
            input.pairings.some((pairing) => pairing.environmentId === list.addedBy && mayIntroduce(pairing)),
          )
        // A pairing that reaches it already is one whose machine has not said who it is yet.
        const reached = input.pairings.some(
          (pairing) => pairing.environmentId === place.id || pairing.endpoint === place.tailnet,
        )
        return view(introducers || reached ? { kind: 'introducing' } : { kind: 'cannot-open', why: 'pair' })
      }
      case 'ssh':
        return view({ kind: 'needs-set-up' })
      case 'container':
        // The container of a paired machine is listed among this device's
        // machines as soon as the shell hears of it, so it is left to that row.
        return pairedWith(place.addedBy) ? [] : view({ kind: 'cannot-open', why: 'through' })
      case 'wsl':
        return view({ kind: 'cannot-open', why: 'elsewhere' })
    }
  })
}
