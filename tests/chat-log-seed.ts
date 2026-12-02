import { createChatLogs, type ChatReceiptRow, type ChatRow } from '../src/server/db/chat-logs'
import type { StudioDatabase } from '../src/server/db/database'
import { testChatDatabase } from './studio-database'

// A chat's history for a test, written to its log in the database as the
// runtime writes it: from events as JSON lines, the way a test reads them
// most easily. An event with a `seq` is that row; a merged run of deltas
// (`parts`, each `[id, createdAt, length, seq]`) is one row from its own
// number to its last delta's; an event without a number is numbered after
// the one before. A line `{"receipt": {...}}` is a command's receipt. Blank
// lines are passed over.

type SeedEvent = { type?: unknown; seq?: unknown; parts?: unknown; payload?: { turnId?: unknown } }

export async function seedChatLog(
  path: string,
  root: string,
  lines: string,
  database: StudioDatabase = testChatDatabase(),
): Promise<void> {
  const rows: ChatRow[] = []
  const receipts: ChatReceiptRow[] = []
  let last = 0
  for (const text of lines.split('\n')) {
    if (!text.trim()) continue
    const value = JSON.parse(text) as SeedEvent & { receipt?: ChatReceiptRow }
    if (value.receipt) {
      receipts.push(value.receipt)
      continue
    }
    const own = typeof value.seq === 'number' && value.seq > last ? value.seq : last + 1
    const partSeqs = Array.isArray(value.parts)
      ? (value.parts as unknown[]).flatMap((part) =>
          Array.isArray(part) && typeof part[3] === 'number' ? [part[3]] : [],
        )
      : []
    const seq = Math.max(own, ...partSeqs)
    rows.push({
      seq,
      firstSeq: own,
      type: String(value.type),
      turnId: typeof value.payload?.turnId === 'string' ? value.payload.turnId : null,
      body: JSON.stringify(typeof value.seq === 'number' ? value : { ...value, seq: own }),
    })
    last = seq
  }
  await createChatLogs({ database }).append(path, root, rows, receipts)
}
