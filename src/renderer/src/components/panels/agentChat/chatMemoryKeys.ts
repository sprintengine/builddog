import {
  formatChatAddress,
  isChatAddress,
  parseChatAddress,
} from '../../../../../../packages/studio-protocol/src/environment'
import { isMeshConversationPane } from '../../../../../shared/tailnet-mesh'
import { chatTargetOfRecord } from '../../../../../shared/chat-views'
import type { Workspace } from '../../../../../shared/workspace'
import { pairedRoute } from '../../../studio/environmentStudio'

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

/**
 * The address a window record names, for the agent an old key filed it by;
 * null while it cannot be known. `holds` says whether the window still keeps
 * that record: a key of one it does not can never be moved, and is left to
 * age out of its store like any other.
 */
export type RecordChatAddress = ((recordId: string, agentId: string) => string | null) & {
  holds(recordId: string): boolean
}

/**
 * A key an earlier build filed by the window's record (`[recordId, agentId]`,
 * or `<recordId>:<agentId>` for the view memory), read as its parts; null for
 * a key filed by address already. A record id never holds a colon, and an
 * address always does, so the two never read alike.
 */
export function recordKeyOf(key: string): { recordId: string; agentId: string } | null {
  if (key.startsWith('[')) {
    let parts: unknown
    try {
      parts = JSON.parse(key)
    } catch {
      return null
    }
    if (!Array.isArray(parts) || parts.length !== 2) return null
    const [first, agentId] = parts as unknown[]
    if (typeof first !== 'string' || typeof agentId !== 'string' || parseChatAddress(first)) return null
    return first.includes(':') ? null : { recordId: first, agentId }
  }
  const colon = key.indexOf(':')
  return colon > 0 ? { recordId: key.slice(0, colon), agentId: key.slice(colon + 1) } : null
}

/**
 * The entries with every record key the resolver knows moved to its address,
 * `pick` choosing between two that land on one key. The same object when
 * nothing moved, so a second run is no write.
 */
export function rekeyedEntries<T>(
  entries: Record<string, T>,
  addressOf: RecordChatAddress,
  pick: (a: T, b: T) => T,
): Record<string, T> {
  let next: Record<string, T> | null = null
  for (const [key, value] of Object.entries(entries)) {
    const old = recordKeyOf(key)
    const address = old ? addressOf(old.recordId, old.agentId) : null
    if (!old || !address) continue
    next ??= { ...entries }
    delete next[key]
    const target = chatMemoryKey(address, old.agentId)
    const there = next[target]
    next[target] = there === undefined ? value : pick(there, value)
  }
  return next ?? entries
}

/** What the window knows of environment ids: the window's own Studio's, and each route's. */
export type WindowEnvironmentIds = { local: string | null; ofRoute(route: string): string | null }

/** A chat's address in an environment, as one string; null for an id an address cannot carry, or none. */
export function chatAddressIn(environmentId: string | null, chatId: string): string | null {
  const address = { environmentId, chatId }
  return isChatAddress(address) ? formatChatAddress(address) : null
}

/** A chat's address on a route (null: the window's own Studio), or null while its environment's id is not known. */
export function chatAddressOn(route: string | null, chatId: string, ids: WindowEnvironmentIds): string | null {
  return chatAddressIn(route === null ? ids.local : ids.ofRoute(route), chatId)
}

/** Whether any key is still filed by a record the window keeps, so a later call may move it. */
export function holdsRecordKeys(keys: Iterable<string>, addressOf: RecordChatAddress): boolean {
  for (const key of keys) {
    const old = recordKeyOf(key)
    if (old && addressOf.holds(old.recordId)) return true
  }
  return false
}

type TabRecord = { type?: unknown; component?: unknown; config?: unknown; children?: unknown }

/** The paired chat a layout's tab follows for this agent, if one does. */
function pairedTabOf(
  layoutModel: unknown,
  agentId: string,
): { connectionId: string; remoteWorkspaceId: string } | null {
  let found: { connectionId: string; remoteWorkspaceId: string } | null = null
  const walk = (node: unknown): void => {
    if (found || !node || typeof node !== 'object') return
    const record = node as TabRecord
    if (record.type === 'tab' && isMeshConversationPane(record.component)) {
      const config = record.config as { connectionId?: unknown; remoteWorkspaceId?: unknown; remoteAgentId?: unknown }
      if (
        config?.remoteAgentId === agentId &&
        typeof config.connectionId === 'string' &&
        config.connectionId &&
        typeof config.remoteWorkspaceId === 'string' &&
        config.remoteWorkspaceId
      )
        found = { connectionId: config.connectionId, remoteWorkspaceId: config.remoteWorkspaceId }
    }
    if (Array.isArray(record.children)) for (const child of record.children) walk(child)
  }
  const model = layoutModel as { layout?: unknown; borders?: unknown } | null | undefined
  walk(model?.layout)
  if (Array.isArray(model?.borders)) for (const border of model.borders) walk(border)
  return found
}

/**
 * Where what an earlier build filed by a window record's agent (a draft, a
 * pending send, a chat's view memory) belongs now: a paired chat's tab (in the
 * record attached for it, or in any other) is that machine's chat, under the
 * agent id the tab names, which is the id the old key filed it by; else the
 * chat the record names (`chatTargetOfRecord`): this computer's, or an SSH
 * machine's or WSL distribution's copy under its own id there, or the paired
 * chat an attached record was made for.
 *
 * Only the one-time move of those old keys reads it (`followChatMemoryRekey`):
 * nothing files a chat by its record any more.
 */
export function recordChatAddressOf(
  workspaces: readonly Pick<Workspace, 'id' | 'environment' | 'remoteOrigin'>[],
  ids: WindowEnvironmentIds,
  // The layout of the record's chat's view (`windowChatViews.ts`), where its paired tabs are.
  layoutOf: (recordId: string) => unknown,
): RecordChatAddress {
  const byId = new Map(workspaces.map((workspace) => [workspace.id, workspace]))
  const addressOf = (recordId: string, agentId: string): string | null => {
    const record = byId.get(recordId)
    if (!record) return null
    const tab = pairedTabOf(layoutOf(recordId), agentId)
    if (tab) return chatAddressOn(pairedRoute(tab.connectionId), tab.remoteWorkspaceId, ids)
    const chat = chatTargetOfRecord(record)
    return chatAddressOn(chat.route, chat.chatId, ids)
  }
  return Object.assign(addressOf, { holds: (recordId: string) => byId.has(recordId) })
}
