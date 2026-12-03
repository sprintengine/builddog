import {
  formatChatAddress,
  isChatAddress,
  parseChatAddress,
} from '../../../../../../packages/studio-protocol/src/environment'

// What this window remembers of a chat (its agents' drafts, pending sends and
// how each conversation was left) is filed under the chat's address and the
// agent: the same key wherever the chat runs and whichever window record
// holds its tab, as the chat's own environment names it.
//
// Pure: no storage, no React.

/** The key a chat's agent's memory is filed under: `[<environmentId>:<chatId>, agentId]`. */
export function chatMemoryKey(address: string, agentId: string): string {
  return JSON.stringify([address, agentId])
}

/** What the window knows of environment ids: the window's own Studio's, and each route's. */
export type WindowEnvironmentIds = { local: string | null; ofRoute(route: string): string | null }

/** A chat's address in an environment, as one string; null for an id an address cannot carry, or none. */
export function chatAddressIn(environmentId: string | null, chatId: string): string | null {
  const address = { environmentId, chatId }
  return isChatAddress(address) ? formatChatAddress(address) : null
}

/** The environment of the chat a memory key (`chatMemoryKey`) files; null for a key that names no address. */
export function chatMemoryEnvironmentOf(key: string): string | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(key)
  } catch {
    return null
  }
  return Array.isArray(parsed) ? (parseChatAddress(parsed[0])?.environmentId ?? null) : null
}

/** A chat's address on a route (null: the window's own Studio), or null while its environment's id is not known. */
export function chatAddressOn(route: string | null, chatId: string, ids: WindowEnvironmentIds): string | null {
  return chatAddressIn(route === null ? ids.local : ids.ofRoute(route), chatId)
}
