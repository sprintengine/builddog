import { useSyncExternalStore } from 'react'

import type { ExtensionDoorContributionView } from '../../../../packages/studio-protocol/src/extensions-types'

// The other servers that have each surface door, as this window reaches them:
// a paired desktop, a WSL distribution, an SSH machine, or a WSL distribution
// or an SSH machine that a paired desktop carries this window to.
// machine-doors.tsx follows those servers and keeps this list, and a door's
// pane (SurfaceDoorPane.tsx) reads it to draw one door merged from every
// server that has it (docs/decisions/0002-one-door-for-each-extension.md).
// The window's own server is not in it: the pane adds that one itself.

/** Another server that has a door: the route that the window reaches it by, its name, and the door as it declares it. */
export type DoorServer = { route: string; name: string; door: ExtensionDoorContributionView }

const NONE: readonly DoorServer[] = []

let servers = new Map<string, readonly DoorServer[]>()
const listeners = new Set<() => void>()

const keyOf = (extensionId: string, doorId: string): string => `${extensionId}\n${doorId}`

/** Replace the whole list: for each extension and door, the servers that have it, in the window's order. */
export function setDoorServers(next: ReadonlyMap<string, readonly DoorServer[]>): void {
  const before = servers
  const made = new Map<string, readonly DoorServer[]>()
  for (const [key, list] of next) {
    // A list that reads the same keeps its identity, so a pane that draws it does not start over.
    const held = before.get(key)
    made.set(key, held && JSON.stringify(held) === JSON.stringify(list) ? held : list)
  }
  servers = made
  for (const listener of [...listeners]) listener()
}

/** The key that `setDoorServers` files a door's servers under. */
export function doorServersKey(extensionId: string, doorId: string): string {
  return keyOf(extensionId, doorId)
}

/** The other servers that have a door now. */
export function getDoorServers(extensionId: string, doorId: string): readonly DoorServer[] {
  return servers.get(keyOf(extensionId, doorId)) ?? NONE
}

export function subscribeDoorServers(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** The other servers that have a door, as a React hook. */
export function useDoorServers(extensionId: string, doorId: string): readonly DoorServer[] {
  const read = (): readonly DoorServer[] => getDoorServers(extensionId, doorId)
  return useSyncExternalStore(subscribeDoorServers, read, read)
}
