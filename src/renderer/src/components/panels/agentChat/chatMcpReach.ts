import { useSyncExternalStore } from 'react'

import type {
  ConversationMcpServerAction,
  ConversationMcpServerActionResult,
} from '../../../../../shared/conversation-runtime'

// What a chat lends the Extensions page about its MCP servers: the folder and
// CLI whose servers it reads, and, while its session is live, its hand on
// them (sign in, reconnect) as far as its CLI allows. The page stands beside
// the window's chat and lists this machine's MCP servers; it reads how each
// one is doing from the chat beside it, and its Sign in and Retry buttons act
// through that chat's session, because a sign-in belongs to a session.
//
// A module-level seam keyed by the chat's workspace id: the chat registers
// while it is mounted (it stays mounted under a page), and the page reads the
// window's active chat. No store, so nothing re-renders the window.

export type ChatMcpReach = {
  /** The folder the chat's CLI reads its servers in, on this machine. */
  workspaceRoot: string
  /** The chat's CLI, whose servers are read. */
  cli: string
  /** Present while the chat's session can act on its servers. */
  actions?: {
    available: readonly ConversationMcpServerAction[]
    run: (serverId: string, action: ConversationMcpServerAction) => Promise<ConversationMcpServerActionResult>
  }
}

const reaches = new Map<string, { token: symbol; reach: ChatMcpReach }>()
const listeners = new Set<() => void>()

function emit(): void {
  for (const listener of listeners) listener()
}

/**
 * Register what a chat lends; returns the way to take it back. A later
 * registration for the same chat replaces an earlier one, and taking back an
 * older one leaves the newer in place.
 */
export function lendChatMcpReach(workspaceId: string, reach: ChatMcpReach): () => void {
  const token = Symbol(workspaceId)
  reaches.set(workspaceId, { token, reach })
  emit()
  return () => {
    if (reaches.get(workspaceId)?.token !== token) return
    reaches.delete(workspaceId)
    emit()
  }
}

export function chatMcpReachOf(workspaceId: string | null): ChatMcpReach | null {
  return workspaceId ? (reaches.get(workspaceId)?.reach ?? null) : null
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** The reach a chat lends, followed live. */
export function useChatMcpReach(workspaceId: string | null): ChatMcpReach | null {
  return useSyncExternalStore(
    subscribe,
    () => chatMcpReachOf(workspaceId),
    () => null,
  )
}
