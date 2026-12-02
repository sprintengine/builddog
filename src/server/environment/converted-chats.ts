import type { ConvertedChat } from '../../shared/workspace-sync'
import type { StudioDatabase } from '../db/database'

// The records that stood here for another machine's chat, as format 10 left
// them: where each chat is now. A window reads where each chat went, to move
// what it filed under the old record (its drafts, a link) and to leave out a
// distribution's row of a chat that is this computer's now.

export type ConvertedChatsStore = {
  /** Every row, as it stands. */
  list(): ConvertedChat[]
}

type Row = {
  old_id: string
  route: string
  chat_id: string
  address: string | null
  here: number
}

export function createConvertedChatsStore(database: Pick<StudioDatabase, 'readNow'>): ConvertedChatsStore {
  const rows = database
    .readNow<Row>('SELECT old_id, route, chat_id, address, here FROM converted_chats ORDER BY old_id')
    .map((row): ConvertedChat => ({
      oldId: row.old_id,
      route: row.route,
      chatId: row.chat_id,
      address: row.address,
      here: row.here === 1,
    }))
  return { list: () => rows.map((chat) => ({ ...chat })) }
}
