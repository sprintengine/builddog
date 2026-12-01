import type { ConvertedChat } from '../../shared/workspace-sync'
import type { StudioDatabase } from '../db/database'

// The records that stood here for another machine's chat, as format 10 left
// them (`db/converted-chats-step.ts`): where each chat is now, and the record
// a hand-over has yet to deliver. The hand-over reads the records from here
// and lets each go once it is planned (environment-migration-stores.ts); a
// window reads where each chat went, to move what it filed under the old
// record (its drafts, a link) and to leave out a distribution's row of a chat
// that is this computer's now.

export type ConvertedChatsStore = {
  /** Every row, as it stands. */
  list(): ConvertedChat[]
  /** The records still waiting to be handed over, with the route each goes to. */
  waitingBodies(): Array<{ oldId: string; route: string; body: Record<string, unknown> }>
  /** A record now planned for its hand-over: its body is the hand-over's from here on. */
  letGo(oldId: string): Promise<void>
}

type Row = {
  old_id: string
  route: string
  chat_id: string
  address: string | null
  here: number
  body: string | null
}

export function createConvertedChatsStore(database: Pick<StudioDatabase, 'readNow' | 'run'>): ConvertedChatsStore {
  const rows = database
    .readNow<Row>('SELECT old_id, route, chat_id, address, here, body FROM converted_chats ORDER BY old_id')
    .map((row) => ({
      chat: {
        oldId: row.old_id,
        route: row.route,
        chatId: row.chat_id,
        address: row.address,
        here: row.here === 1,
      } satisfies ConvertedChat,
      body: row.body,
    }))
  const byId = new Map(rows.map((row) => [row.chat.oldId, row]))
  return {
    list: () => rows.map((row) => ({ ...row.chat })),
    waitingBodies: () =>
      rows.flatMap((row) => {
        if (row.chat.here || row.body === null) return []
        try {
          const body = JSON.parse(row.body) as unknown
          return typeof body === 'object' && body !== null && !Array.isArray(body)
            ? [{ oldId: row.chat.oldId, route: row.chat.route, body: body as Record<string, unknown> }]
            : []
        } catch {
          return []
        }
      }),
    async letGo(oldId) {
      const row = byId.get(oldId)
      if (!row || row.body === null) return
      await database.run('UPDATE converted_chats SET body = NULL WHERE old_id = ?', [oldId])
      row.body = null
    },
  }
}

/**
 * The machines a start reaches for their hand-over: those the journal has
 * records waiting for, and those a record format 10 kept is still to be
 * handed to, which no plan has listed yet (a WSL distribution is planned only
 * once it has said how it spells a drive path). Never a machine with nothing
 * waiting for it.
 */
export function routesToHandOverAtStart(
  waiting: readonly string[],
  chats: Pick<ConvertedChatsStore, 'waitingBodies'>,
): string[] {
  return [...new Set([...waiting, ...chats.waitingBodies().map((record) => record.route)])]
}
