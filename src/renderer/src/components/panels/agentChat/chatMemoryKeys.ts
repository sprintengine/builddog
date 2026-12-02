import {
  formatChatAddress,
  isChatAddress,
  parseChatAddress,
} from '../../../../../../packages/studio-protocol/src/environment'
import { isMeshConversationPane } from '../../../../../shared/tailnet-mesh'
import { chatTargetOfRecord, type ChatView } from '../../../../../shared/chat-views'
import type { Workspace } from '../../../../../shared/workspace'
import type { ConvertedChat } from '../../../../../shared/workspace-sync'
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
  /**
   * The address a chat filed by address is at now, when it moved: a WSL
   * terminal chat that is this computer's since format 10, from its
   * distribution's address. Null for one that did not move, or not yet known.
   */
  moved?(address: string): string | null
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

/** A key filed by address (`[<environmentId>:<chatId>, agentId]`), read as its parts; null for any other. */
function addressKeyOf(key: string): { address: string; agentId: string } | null {
  if (!key.startsWith('[')) return null
  let parts: unknown
  try {
    parts = JSON.parse(key)
  } catch {
    return null
  }
  if (!Array.isArray(parts) || parts.length !== 2) return null
  const [address, agentId] = parts as unknown[]
  return typeof address === 'string' && typeof agentId === 'string' && parseChatAddress(address)
    ? { address, agentId }
    : null
}

/**
 * Where something an earlier build filed belongs now: under its record's
 * chat for a key filed by record, or under the address its chat moved to;
 * null where it stays (or where that is not known yet).
 */
export function movedChatMemoryKey(key: string, addressOf: RecordChatAddress): string | null {
  const old = recordKeyOf(key)
  if (old) {
    const address = addressOf(old.recordId, old.agentId)
    return address ? chatMemoryKey(address, old.agentId) : null
  }
  const filed = addressKeyOf(key)
  const moved = filed ? (addressOf.moved?.(filed.address) ?? null) : null
  return filed && moved && moved !== filed.address ? chatMemoryKey(moved, filed.agentId) : null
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
    const target = movedChatMemoryKey(key, addressOf)
    if (!target) continue
    next ??= { ...entries }
    delete next[key]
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
 * The layout of the view a record format 10 let go of left behind: the view
 * made from it, or, for a second record of the same chat that format 9 merged
 * into one view (made from the other), the view at the chat it stood for.
 */
export function formerRecordLayout(
  views: ReadonlyArray<Pick<ChatView, 'fromRecord' | 'route' | 'chatId' | 'layoutModel'>>,
  converted: readonly Pick<ConvertedChat, 'oldId' | 'route' | 'chatId' | 'here'>[],
  recordId: string,
): unknown {
  const made = views.find((view) => view.fromRecord === recordId)
  if (made) return made.layoutModel
  const went = converted.find((chat) => chat.oldId === recordId && !chat.here)
  return went ? views.find((view) => view.route === went.route && view.chatId === went.chatId)?.layoutModel : undefined
}

/**
 * Where what an earlier build filed by a window record's agent (a draft, a
 * pending send, a chat's view memory) belongs now: a paired chat's tab (in the
 * record attached for it, or in any other) is that machine's chat, under the
 * agent id the tab names, which is the id the old key filed it by; else the
 * chat the record names (`chatTargetOfRecord`): this computer's.
 *
 * A record format 10 let go of (`converted`) is the chat it stood for, where
 * that chat went: another machine's under its id there (moved once that
 * machine has said its id), or this computer's own, a WSL terminal chat,
 * whose memory filed under its distribution's address moves here too.
 *
 * Only the one-time move of those old keys reads it (`followChatMemoryRekey`):
 * nothing files a chat by its record any more.
 */
export function recordChatAddressOf(
  workspaces: readonly Pick<Workspace, 'id'>[],
  ids: WindowEnvironmentIds,
  // The layout of the record's chat's view (`windowChatViews.ts`), where its paired tabs are.
  layoutOf: (recordId: string) => unknown,
  converted: readonly ConvertedChat[] = [],
): RecordChatAddress {
  const byId = new Map(workspaces.map((workspace) => [workspace.id, workspace]))
  const convertedById = new Map(converted.map((chat) => [chat.oldId, chat]))
  const addressOf = (recordId: string, agentId: string): string | null => {
    const record = byId.get(recordId)
    if (!record) {
      const went = convertedById.get(recordId)
      if (!went) return null
      // An agent of its view following another paired chat is that chat's, as it was before.
      const pane = pairedTabOf(layoutOf(recordId), agentId)
      if (pane) return chatAddressOn(pairedRoute(pane.connectionId), pane.remoteWorkspaceId, ids)
      return went.here ? chatAddressIn(ids.local, went.oldId) : chatAddressOn(went.route, went.chatId, ids)
    }
    const tab = pairedTabOf(layoutOf(recordId), agentId)
    if (tab) return chatAddressOn(pairedRoute(tab.connectionId), tab.remoteWorkspaceId, ids)
    const chat = chatTargetOfRecord(record)
    return chatAddressOn(chat.route, chat.chatId, ids)
  }
  const moved = (address: string): string | null => {
    for (const chat of converted)
      if (chat.here && chatAddressOn(chat.route, chat.chatId, ids) === address)
        return chatAddressIn(ids.local, chat.oldId)
    return null
  }
  return Object.assign(addressOf, {
    holds: (recordId: string) => byId.has(recordId) || convertedById.has(recordId),
    moved,
  })
}
