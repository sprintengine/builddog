import type { StudioMethodResult } from '../../../packages/studio-protocol/src/public'
import type { ConversationEvent } from '../../shared/conversation-runtime'
import type { StudioChatExportRead, StudioChatRef } from './studio-rpc-types'

// A chat's export (`conversation.exportPage`), read once for its first page
// and held while the rest are cut from it.

type ChatExport = Extract<StudioChatExportRead, { ok: true }>

/** How long a chat's export read for its first page is held for the pages after it, from its last read. */
const EXPORT_HELD_MS = 5 * 60_000
/**
 * How long an export is still held once the connection that last read it
 * closed: a client sends every unanswered request again on the connection it
 * reconnects with, so a dropped export's next page is asked for there. Past
 * this, nobody is coming back for it.
 */
const EXPORT_HELD_AFTER_CLOSE_MS = 60_000
/** The exports one client may have held at once; a newer one lets go of the oldest. */
const EXPORTS_HELD_PER_CLIENT = 2
/** About as much of an export as one page carries, measured as its JSON. */
const EXPORT_PAGE_CHARS = 4 * 1024 * 1024

/** One page, cut from the export at `offset`. */
function pageOf(read: ChatExport, offset: number): StudioMethodResult<'conversation.exportPage'> {
  // The events, then the pictures, as one run of items a page is cut from.
  const pictures = Object.entries(read.attachments)
  const total = read.events.length + pictures.length
  const events: ConversationEvent[] = []
  const attachments: Record<string, { mediaType: string; dataBase64: string }> = {}
  let at = offset
  let size = 0
  while (at < total) {
    const item = at < read.events.length ? read.events[at]! : pictures[at - read.events.length]!
    const itemSize = JSON.stringify(item).length
    // Every page carries at least one item, however big.
    if (at > offset && size + itemSize > EXPORT_PAGE_CHARS) break
    if (at < read.events.length) events.push(item as ConversationEvent)
    else {
      const [ref, picture] = item as [string, { mediaType: string; dataBase64: string }]
      attachments[ref] = picture
    }
    size += itemSize
    at++
  }
  return { chat: read.chat, events, attachments, nextOffset: at < total ? at : null }
}

export function createChatExports(now: () => number) {
  // By client, chat and export id, each with the time it was last read and the
  // connection that last read it; once that one closes, when it closed.
  const held = new Map<string, { read: ChatExport; at: number; connectionId: string; closedAt?: number }>()
  // The one sweep a close arms, so a dropped export is let go of though no
  // other export is asked for.
  let sweep: ReturnType<typeof setTimeout> | undefined

  function letGoOfStale(): void {
    const clock = now()
    for (const [id, { at, closedAt }] of held)
      if (clock - at > EXPORT_HELD_MS || (closedAt !== undefined && clock - closedAt >= EXPORT_HELD_AFTER_CLOSE_MS))
        held.delete(id)
  }

  return {
    /** The page at `offset`; the first is read afresh. Null once the export is no longer held. */
    async page(
      asked: { client: string; chat: StudioChatRef; exportId: string; connectionId: string },
      offset: number,
      read: () => Promise<StudioChatExportRead>,
    ): Promise<
      | { ok: true; page: StudioMethodResult<'conversation.exportPage'> }
      | Extract<StudioChatExportRead, { ok: false }>
      | null
    > {
      const { client, chat, connectionId } = asked
      const id = [client, chat.workspaceId, chat.agentId, asked.exportId].join('\u0000')
      letGoOfStale()
      if (offset === 0) {
        const at = now()
        const whole = await read()
        if (!whole.ok) return whole
        held.delete(id)
        held.set(id, { read: whole, at, connectionId })
        const own = [...held.keys()].filter((other) => other.startsWith(`${client}\u0000`))
        for (const oldest of own.slice(0, -EXPORTS_HELD_PER_CLIENT)) held.delete(oldest)
      }
      const kept = held.get(id)
      if (!kept) return null
      kept.at = now()
      kept.connectionId = connectionId
      delete kept.closedAt
      const page = pageOf(kept.read, offset)
      if (page.nextOffset === null) held.delete(id)
      return { ok: true, page }
    },
    /** An export is read page by page on one connection. With it gone, its pages wait only for the reconnect that asks for the next one. */
    connectionClosed(connectionId: string): void {
      let orphaned = false
      for (const entry of held.values())
        if (entry.connectionId === connectionId && entry.closedAt === undefined) {
          entry.closedAt = now()
          orphaned = true
        }
      if (!orphaned) return
      clearTimeout(sweep)
      sweep = setTimeout(letGoOfStale, EXPORT_HELD_AFTER_CLOSE_MS)
      sweep.unref?.()
    },
    close(): void {
      clearTimeout(sweep)
      held.clear()
    },
  }
}
