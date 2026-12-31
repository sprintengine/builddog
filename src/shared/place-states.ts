import type { EnvironmentId } from '../../packages/studio-protocol/src/environment'
import { SHARED_PLACE_KINDS, type SharedPlace, type SharedPlaces } from '../../packages/studio-protocol/src/places'
import { copy } from './copy'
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
// - a WSL distribution, and an SSH machine, is reached through the desktop
//   that holds it, for the owner's own devices alone (owner ruling
//   2026-12-18): the machine that runs the distribution (`via`), and the one
//   that added the SSH machine. A desktop paired with that desktop as the
//   owner's own lists it as a machine, so it is left to that row, as a
//   container is. A phone paired with it so opens it through that desktop.
//   Without such a pairing, a desktop opens an SSH machine with its own SSH,
//   and a WSL distribution is opened only by the machine that runs it.
// A browser tab reaches only the server that it is on, so every other place
// is one that it cannot open. A phone has no SSH, and opens chats only on the
// machines that it is paired with: the tailnet machines that it is paired
// with or introduced to, and the distributions and SSH machines that those
// desktops carry it to.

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
  /** The managed policy of this device does not allow it; `words` says so. */
  | { kind: 'refused'; words: string }
  /** A WSL distribution or an SSH machine that a phone opens through the desktop that holds it. */
  | { kind: 'carried' }
  | { kind: 'cannot-open'; why: PlaceUnreachable }

export type PlaceView = {
  place: SharedPlace
  /** What the machine that added the place is called here; null when it is the server that this device reads. */
  addedBy: string | null
  /** Whether this device knows what the machine that added it is called. */
  addedByKnown: boolean
  here: PlaceHere
}

/** One of this device's pairings with another machine: a desktop's in its mesh, a phone's in its saved list. */
export type Pairing = Pick<MeshConnection, 'environmentId' | 'endpoint' | 'pairedVia' | 'machineName'> & {
  scopes: readonly string[]
}

/** A pairing through which an introduction may be asked: a direct one, as the owner's own (`canIntroduceThrough`). */
export function mayIntroduce(pairing: Pairing): boolean {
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
  /** A desktop client opens places itself, a phone the tailnet machines alone, a browser tab only its own server. */
  client: 'desktop' | 'phone' | 'browser'
  /** What this device calls a machine, when it has a name for it. */
  nameOf: (id: EnvironmentId) => string | null
  /** Why the managed policy of this desktop opens no SSH machine, in words, when it does not. */
  sshRefused?: string | null
}): PlaceView[] {
  const places = sharedPlacesOf(input.shared)
  const listedAs = new Map(places.map((place) => [place.id, place.name]))
  const name = (id: EnvironmentId): string | null =>
    input.nameOf(id) ??
    input.pairings.find((pairing) => pairing.environmentId === id)?.machineName ??
    listedAs.get(id) ??
    null
  const pairedWith = (id: EnvironmentId) => input.pairings.some((pairing) => pairing.environmentId === id)
  // A desktop carries only the owner's own devices to its distributions and SSH machines.
  const carriedBy = (id: EnvironmentId) =>
    input.pairings.some((pairing) => pairing.environmentId === id && tailnetDeviceIsOwners(pairing.scopes))
  return places.flatMap((place): PlaceView[] => {
    if (place.id === input.self) return []
    // A kind that a newer version added is one that this version cannot draw or open.
    if (!(SHARED_PLACE_KINDS as readonly string[]).includes(place.kind)) return []
    const own = place.addedBy === input.self
    const addedBy = own ? null : name(place.addedBy)
    const view = (here: PlaceHere): PlaceView[] => [{ place, addedBy, addedByKnown: own || addedBy !== null, here }]
    // A desktop's shell lists such a place as a machine, so it is left to that row; a phone opens it there.
    const carried = (): PlaceView[] => (input.client === 'phone' ? view({ kind: 'carried' }) : [])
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
        if (carriedBy(place.addedBy)) return carried()
        if (input.client === 'phone') return view({ kind: 'cannot-open', why: 'ssh' })
        return view(input.sshRefused ? { kind: 'refused', words: input.sshRefused } : { kind: 'needs-set-up' })
      case 'container':
        if (input.client === 'phone') return view({ kind: 'cannot-open', why: 'elsewhere' })
        // The container of a paired machine is listed among this device's
        // machines as soon as the shell hears of it, so it is left to that row.
        return pairedWith(place.addedBy) ? [] : view({ kind: 'cannot-open', why: 'through' })
      case 'wsl':
        if (carriedBy(place.via)) return carried()
        return view(
          pairedWith(place.via) ? { kind: 'cannot-open', why: 'elsewhere' } : { kind: 'cannot-open', why: 'through' },
        )
    }
  })
}

const words = copy.places.learnedPlaces

/** The words that follow a known place's state: the machine that added it, when another one did. */
export function addedByWords(view: PlaceView | undefined): string | null {
  if (!view || (view.addedByKnown && view.addedBy === null)) return null
  return words.addedBy(view.addedBy ?? words.someone.toLowerCase())
}

/** A machine's state, and then the machine that added it when another one did. */
export function withAddedBy(state: string, addedBy: string | null): string {
  if (!addedBy) return state
  return /[.…!?]$/u.test(state) ? `${state} ${addedBy}` : `${state}. ${addedBy}`
}

/** What a place that this device does not list says about itself, in one or two sentences. */
export function placeSentence(view: PlaceView): string {
  const by = view.addedBy ?? (view.addedByKnown ? null : words.someone)
  const named = by ?? words.someone
  switch (view.here.kind) {
    case 'known':
      return ''
    case 'introducing':
      return words.introducing(named)
    case 'needs-set-up':
      return words.needsSetUp(named)
    case 'refused':
      return view.here.words
    case 'carried':
      return words.carried(named)
    case 'cannot-open':
      switch (view.here.why) {
        case 'pair':
          return words.pair(named)
        case 'through':
          return words.through(named)
        case 'elsewhere':
          return words.elsewhere(named)
        case 'ssh':
          return words.ssh(by)
        case 'browser':
          return words.browser(by)
      }
  }
}
