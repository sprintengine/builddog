// How a host reads what a worker hands to `registerPanels`, with the words
// that tell the extension's author what is wrong. The testing kit's fake host
// and Studio's worker process both read a registration with this, so an
// author sees the same sentence in a test and in BuildDog. It imports
// nothing, since Studio's worker entry bundles it.

/** The part of a panel's server that a host calls. */
export type RegisteredPanelServer = {
  subscribe(...args: never[]): unknown
  reopen(...args: never[]): unknown
  receive(...args: never[]): unknown
  unsubscribe(...args: never[]): unknown
}

/**
 * The panels in `list` by id, each made with definePanel: an object with its
 * id and a server that has every method a host calls. Throws a sentence for
 * the author when `list` is not a list, when a panel is not one, and when an
 * id is registered already or twice in `list`.
 */
export function readPanelRegistrations<Server extends RegisteredPanelServer>(
  extensionId: string,
  list: unknown,
  registered: { has(id: string): boolean },
): Map<string, Server> {
  if (!Array.isArray(list)) throw new Error(`Extension "${extensionId}" registers its panels as a list.`)
  const batch = new Map<string, Server>()
  for (const panel of list as Array<{ id?: unknown; server?: Partial<Record<string, unknown>> } | null>) {
    const id = panel?.id
    const server = panel?.server
    if (typeof id !== 'string' || !server || (server.id !== undefined && server.id !== id))
      throw new Error(
        `Extension "${extensionId}" registers panels made with definePanel, each with its id and its server.`,
      )
    for (const member of ['subscribe', 'reopen', 'receive', 'unsubscribe'])
      if (typeof server[member] !== 'function')
        throw new Error(`Panel "${id}" has no ${member}: register the panel that definePanel made.`)
    if (registered.has(id) || batch.has(id))
      throw new Error(`Extension "${extensionId}" registers panel "${id}" twice.`)
    batch.set(id, server as unknown as Server)
  }
  return batch
}

/** Why a worker cannot serve a panel that it was asked for: it did not register it. */
export function unregisteredPanel(id: string): string {
  return `The worker did not register panel "${id}", so it cannot serve it.`
}
