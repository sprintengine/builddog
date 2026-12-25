import { STUDIO_TERMINALS_CAPABILITY } from '../../../../packages/studio-protocol/src/handshake'

// Which other machines' servers run terminals, as each one says when this
// window connects to it. A WSL distribution's server never does, because the
// computer that holds the distribution opens its terminals itself. An SSH
// machine's does only when its terminal module was installed.

/** Route → whether the server there last said that it runs terminals. */
const said = new Map<string, boolean>()
const listeners = new Set<() => void>()

/** Remember what a route's server says of itself, each time a connection to it opens. */
export function noteServerTerminals(route: string, server: { supports(capability: string): boolean }): void {
  const runs = server.supports(STUDIO_TERMINALS_CAPABILITY)
  if (said.get(route) === runs) return
  said.set(route, runs)
  for (const listener of [...listeners]) listener()
}

/** Whether a route's server runs terminals. A server that has not been heard from yet is taken to. */
export function serverRunsTerminals(route: string): boolean {
  return said.get(route) ?? true
}

/** Hear any of those answers change. Returns the unsubscriber. */
export function watchServerTerminals(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Test seam: forget what every server said. */
export function resetServerTerminalsForTests(): void {
  said.clear()
}
