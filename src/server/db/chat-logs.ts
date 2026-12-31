import { createHash } from 'node:crypto'
import { basename, dirname } from 'node:path'

import type { SqlStatement, StudioDatabase, StudioTransaction } from './database'
import type { SqlParams } from './sqlite'

// A chat's history in the data folder's database: one log per agent of a
// chat (`chat_logs`), its events in order (`chat_events`, keyed by the log
// and the sequence number the event was published under), and its command
// receipts (`chat_receipts`), written in the same transaction as what the
// command committed. A merged run of deltas is one row, keyed by its last
// delta's number, with its first's beside it, as it was one line on disk.
//
// A log is named by its chat's path in the project's store:
// `<store>/<chat>/<agent>`, the store being the project's
// (`~/.builddog/workspaces/<store>/conversations/<chat>/<agent>.jsonl`).
// No file is written there; the name keeps a log beside its chat's other
// files. A chat moved to another project has its rows renamed with it
// (`moveChatLogs`).

/** One stored record: an event, or a merged run of deltas as one. */
export type ChatRecord = {
  /** Its last sequence number: a merged run's last delta's, or the event's own. */
  seq: number
  firstSeq: number
  /** Its length as a line of the old transcript would have been, for the byte budgets of pages. */
  bytes: number
  /** The event as stored, a merged run with its `parts`. */
  body: string
}

/** A row to append: an event (or a merged run) serialized, numbered and typed. */
export type ChatRow = { seq: number; firstSeq: number; type: string; turnId: string | null; body: string }

/** A receipt line as the log writes it (`receiptRecord`): its fields are merged with what was known. */
export type ChatReceiptRow = { id: string; at: number; fp?: string; turnId?: string; answer?: unknown }

/** What the database knows of a log; null for one that has no history yet. */
export type ChatLogInfo = { generation: string; lastSeq: number }

/** The generation of a log nothing was written to yet (the reader's word for it). */
export const EMPTY_CHAT_GENERATION = 'empty'

/** A chat's identity in the database, from its store folder (`<store>/conversations/<chat>`): `<store>/<chat>`. */
export function chatKey(chatFolder: string): string {
  return `${basename(dirname(dirname(chatFolder)))}/${basename(chatFolder)}`
}

/** A log's identity in the database, from the path a transcript of it was kept at: `<store>/<chat>/<agent>`. */
export function chatLogKey(path: string): string {
  return `${chatKey(dirname(path))}/${basename(path).replace(/\.jsonl$/u, '')}`
}

/**
 * The statements that rename a chat's rows from one store's name to
 * another's (`<from>/…` to `<to>/…`): what moving its store folder to
 * another project was for its files. One transaction.
 */
export function moveChatStatements(from: string, to: string): Array<{ sql: string; params: SqlParams }> {
  const prefix = `${from}/`
  const range = [prefix, `${from}0`] as const
  const renamed = (column: string) => `? || substr(${column}, ${prefix.length + 1})`
  const statements: Array<{ sql: string; params: SqlParams }> = []
  for (const table of ['chat_logs', 'chat_events', 'chat_receipts', 'chat_threads', 'chat_search_docs', 'tool_outputs'])
    statements.push({
      sql: `UPDATE ${table} SET log_key = ${renamed('log_key')} WHERE log_key >= ? AND log_key < ?`,
      params: [`${to}/`, ...range],
    })
  for (const table of ['chat_threads', 'chat_search_docs'])
    statements.push({ sql: `UPDATE ${table} SET chat_key = ? WHERE chat_key = ?`, params: [to, from] })
  statements.push({
    sql: `UPDATE tool_details SET log_key = ${renamed('log_key')}, detail_key = ${renamed('detail_key')}
          WHERE log_key >= ? AND log_key < ?`,
    params: [`${to}/`, `${to}/`, ...range],
  })
  statements.push({
    sql: `UPDATE tool_outputs SET detail_key = ${renamed('detail_key')} WHERE detail_key >= ? AND detail_key < ?`,
    params: [`${to}/`, ...range],
  })
  return statements
}

/**
 * A log's generation: a hash of its first record as a line. The first
 * record carries an event id unique to the run that created the log, so a
 * log deleted and begun again never matches a cursor from the old one.
 */
export function chatGeneration(firstLine: Buffer | string): string {
  return createHash('sha256').update(firstLine).digest('base64url').slice(0, 22)
}

const INSERT_BATCH_ROWS = 400

export type ChatLogs = ReturnType<typeof createChatLogs>

export function createChatLogs(options: { database: StudioDatabase }) {
  const db = options.database

  async function info(path: string, _root: string): Promise<ChatLogInfo | null> {
    const row = await db.get<{ generation: string; last_seq: number }>(
      'SELECT generation, last_seq FROM chat_logs WHERE log_key = ?',
      [chatLogKey(path)],
    )
    return row ? { generation: row.generation, lastSeq: row.last_seq } : null
  }

  return {
    info,
    /**
     * Append rows and receipts to a log, in one transaction: all of them or
     * none. A log's first rows begin it, its generation named by the first.
     * Rows alone, which every flush of a streaming reply is, take one round
     * trip to the writer; a receipt is read before it is merged, so it needs
     * the transaction held open.
     */
    async append(
      path: string,
      root: string,
      rows: readonly ChatRow[],
      receipts: readonly ChatReceiptRow[],
    ): Promise<void> {
      const key = chatLogKey(path)
      const statements = rowStatements(key, root, rows)
      if (receipts.length === 0) {
        await db.batch(statements)
        return
      }
      await db.transaction(async (tx) => {
        for (const statement of statements) await tx.run(statement.sql, statement.params)
        await mergeReceipts(tx, key, receipts)
      })
    },
    /** Records newest first, older than `beforeSeq` when given, `limit` at most. */
    async newest(path: string, _root: string, beforeSeq: number | null, limit: number): Promise<ChatRecord[]> {
      const params: SqlParams = beforeSeq === null ? [chatLogKey(path), limit] : [chatLogKey(path), beforeSeq, limit]
      return db.all<ChatRecord>(
        `SELECT seq, first_seq AS firstSeq, bytes, body FROM chat_events
         WHERE log_key = ? ${beforeSeq === null ? '' : 'AND seq < ?'} ORDER BY seq DESC LIMIT ?`,
        params,
      )
    },
    /** Records oldest first, newer than `afterSeq`, `limit` at most. */
    async oldest(path: string, _root: string, afterSeq: number, limit: number): Promise<ChatRecord[]> {
      return db.all<ChatRecord>(
        `SELECT seq, first_seq AS firstSeq, bytes, body FROM chat_events
         WHERE log_key = ? AND seq > ? ORDER BY seq LIMIT ?`,
        [chatLogKey(path), afterSeq, limit],
      )
    },
    /**
     * The newest event of `type` for one tool use (`payload.toolUseId`),
     * however far back it lies: by the log's type index, not a scan of its
     * bytes. The scan runs from the newest and ends at the step itself, so a
     * step near the end of a long chat, as most asked about are, costs little.
     * The text is looked for first, since reading a body as JSON costs more.
     */
    async findTool(path: string, _root: string, type: string, toolUseId: string): Promise<string | undefined> {
      const row = await db.get<{ body: string }>(
        `SELECT body FROM chat_events WHERE log_key = ? AND type = ?
           AND CASE WHEN instr(body, ?) > 0 AND json_valid(body)
                    THEN json_extract(body, '$.payload.toolUseId') = ? END
         ORDER BY seq DESC LIMIT 1`,
        [chatLogKey(path), type, `"toolUseId":${JSON.stringify(toolUseId)}`, toolUseId],
      )
      return row?.body
    },
    /** Whether a log has ever held a question that its agent did not wait for: by the log's type index. */
    async hasOpenQuestions(path: string): Promise<boolean> {
      const row = await db.get(
        `SELECT 1 FROM chat_events WHERE log_key = ? AND type = 'approval_requested'
           AND instr(body, '"blocking":false') > 0 LIMIT 1`,
        [chatLogKey(path)],
      )
      return row !== undefined
    },
    /** Every receipt of a log, oldest first. */
    async receipts(path: string, _root: string): Promise<ChatReceiptRow[]> {
      const rows = await db.all<{ body: string }>(
        'SELECT body FROM chat_receipts WHERE log_key = ? ORDER BY at, rowid',
        [chatLogKey(path)],
      )
      return rows.flatMap((row) => {
        try {
          return [JSON.parse(row.body) as ChatReceiptRow]
        } catch {
          return []
        }
      })
    },
    /** Whether a log has any history. */
    async exists(path: string, root: string): Promise<boolean> {
      return (await info(path, root)) !== null
    },
    /** Delete a log and everything kept with it, in one transaction. */
    async remove(path: string, _root: string): Promise<void> {
      await db.batch(removeStatements(chatLogKey(path)))
    },
  }
}

/** The statements that delete a log's history: its events, receipts, list row and search rows. */
function historyStatements(key: string): Array<{ sql: string; params: SqlParams }> {
  return ['chat_events', 'chat_receipts', 'chat_threads', 'chat_search_docs', 'chat_logs'].map((table) => ({
    sql: `DELETE FROM ${table} WHERE log_key = ?`,
    params: [key],
  }))
}

/** The statements that delete a log and what is kept with it. */
export function removeStatements(key: string): Array<{ sql: string; params: SqlParams }> {
  return [
    ...historyStatements(key),
    ...['tool_details', 'tool_outputs'].map((table) => ({
      sql: `DELETE FROM ${table} WHERE log_key = ?`,
      params: [key],
    })),
  ]
}

/** The statements that append rows to a log, beginning it when it is new. */
function rowStatements(key: string, root: string, rows: readonly ChatRow[]): SqlStatement[] {
  if (rows.length === 0) return []
  const statements: SqlStatement[] = [
    {
      sql: `INSERT INTO chat_logs (log_key, workspace_root, generation, last_seq) VALUES (?, ?, ?, 0)
       ON CONFLICT (log_key) DO UPDATE SET workspace_root = excluded.workspace_root`,
      params: [key, root, chatGeneration(rows[0]!.body)],
    },
  ]
  for (let index = 0; index < rows.length; index += INSERT_BATCH_ROWS) {
    const batch = rows.slice(index, index + INSERT_BATCH_ROWS)
    statements.push({
      sql: `INSERT INTO chat_events (log_key, seq, first_seq, type, turn_id, bytes, body) VALUES ${batch
        .map(() => '(?, ?, ?, ?, ?, ?, ?)')
        .join(', ')}`,
      params: batch.flatMap((row) => [
        key,
        row.seq,
        row.firstSeq,
        row.type,
        row.turnId,
        Buffer.byteLength(row.body) + 1,
        row.body,
      ]),
    })
  }
  statements.push({
    sql: 'UPDATE chat_logs SET last_seq = MAX(last_seq, ?) WHERE log_key = ?',
    params: [rows.at(-1)!.seq, key],
  })
  return statements
}

async function mergeReceipts(tx: StudioTransaction, key: string, receipts: readonly ChatReceiptRow[]): Promise<void> {
  for (const receipt of receipts) {
    const known = await tx.get<{ body: string }>(
      'SELECT body FROM chat_receipts WHERE log_key = ? AND command_id = ?',
      [key, receipt.id],
    )
    let merged: ChatReceiptRow = receipt
    if (known) {
      try {
        const before = JSON.parse(known.body) as ChatReceiptRow
        merged = {
          id: receipt.id,
          at: receipt.at,
          ...((receipt.fp ?? before.fp) ? { fp: receipt.fp ?? before.fp } : {}),
          ...((receipt.turnId ?? before.turnId) ? { turnId: receipt.turnId ?? before.turnId } : {}),
          ...((receipt.answer ?? before.answer) ? { answer: receipt.answer ?? before.answer } : {}),
        }
      } catch {
        merged = receipt
      }
    }
    await tx.run(
      `INSERT INTO chat_receipts (log_key, command_id, at, body) VALUES (?, ?, ?, ?)
       ON CONFLICT (log_key, command_id) DO UPDATE SET at = excluded.at, body = excluded.body`,
      [key, receipt.id, receipt.at, JSON.stringify(merged)],
    )
  }
}
