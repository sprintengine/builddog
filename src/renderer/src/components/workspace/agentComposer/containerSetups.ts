import React from 'react'

// The fresh containers that New chat is having made, each under the draft that
// its chat was sent from. A container takes minutes, and New chat's panel goes
// whenever the person turns to another chat, so the steps are held here: the
// panel that opens on that draft again shows them, and does not send it twice.
// Held in memory only, until the chat starts or its draft is sent again.

export type ContainerSetup = {
  /** Every step taken so far, the newest last. */
  steps: string[]
  /** Why the making failed, once it has. */
  failed: string | null
}

const setups = new Map<string, ContainerSetup>()
const listeners = new Set<() => void>()

export function containerSetupOf(draft: string | null): ContainerSetup | null {
  return (draft !== null && setups.get(draft)) || null
}

/** Say how far a draft's container is; null once there is nothing to say. */
export function setContainerSetup(draft: string, setup: ContainerSetup | null): void {
  if (setup) setups.set(draft, setup)
  else if (!setups.delete(draft)) return
  for (const listener of [...listeners]) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** The setup of the draft that `draftNow` names, read as it changes. */
export function useContainerSetup(draftNow: () => string | null): ContainerSetup | null {
  return React.useSyncExternalStore(subscribe, () => containerSetupOf(draftNow()))
}
