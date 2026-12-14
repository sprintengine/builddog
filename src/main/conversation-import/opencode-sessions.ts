import { stat } from 'node:fs/promises'
import { join } from 'node:path'

import { inferConversationToolKind } from '../../shared/conversation/toolKind'
import type { ConversationJsonValue } from '../../shared/conversation-runtime'
import { asRecord } from '../../shared/records'
import { opencodeDataDir } from '../usage/usage-service'
import { ImportedTranscriptBuilder, recordTime, type ImportedConversation } from './imported-transcript'
import { stringField, type ScannedSession } from './session-files'

// OpenCode keeps every session in one SQLite database, `opencode.db` in its
// data folder. A `session` row names the folder that it ran in, its title and
// its times. Its `message` rows are the person's messages and the model's
// replies, and each message's `part` rows hold what it said: text, reasoning,
// and tool calls with their input and output. A spawned agent's session is a
// session of its own with a parent, and its parent holds its work, so only
// sessions without a parent are listed.
//
// The database is opened read only. OpenCode may be writing to it, so a read
// waits a moment for its lock rather than failing. OpenCode's sessions stay in
// its data folder whichever config folder BuildDog points it at, so a chat
// resumes an imported session from there.

type Database = import('node:sqlite').DatabaseSync

/** OpenCode's database on this machine, which holds the sessions that a person had outside BuildDog. */
export function opencodeDatabasePath(homeDir: string, env: NodeJS.ProcessEnv): string {
  return join(opencodeDataDir(homeDir, env), 'opencode.db')
}

/** The title that OpenCode gives a session until it has named it, which says nothing about it. */
const PLACEHOLDER_TITLE = /^(?:New|Child) session - \d{4}-\d{2}-\d{2}T/

async function openDatabase(path: string): Promise<Database> {
  const { DatabaseSync } = await import('node:sqlite')
  const db = new DatabaseSync(path, { readOnly: true })
  db.exec('PRAGMA busy_timeout = 250')
  return db
}

/** Every session OpenCode saved that a person typed into, newest first. */
export async function scanOpencodeSessions(path: string): Promise<ScannedSession[]> {
  try {
    if (!(await stat(path)).isFile()) return []
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw error
  }
  const db = await openDatabase(path)
  try {
    // The size is what the session's rows hold, summed by the database
    // itself, so no transcript is brought into memory to count it.
    const rows = db
      .prepare(
        `SELECT s.id AS id, s.directory AS directory, s.title AS title,
           s.time_created AS created, s.time_updated AS updated,
           (SELECT COALESCE(SUM(LENGTH(CAST(data AS BLOB))), 0) FROM message WHERE session_id = s.id)
             + (SELECT COALESCE(SUM(LENGTH(CAST(data AS BLOB))), 0) FROM part WHERE session_id = s.id) AS size
         FROM session s
         WHERE s.parent_id IS NULL AND s.time_archived IS NULL`,
      )
      .all() as Array<{ id: string; directory: string; title: string; created: number; updated: number; size: number }>
    // The parts of the person's first messages, read through the index of
    // each session's messages: a tool's output is never read here.
    const firstParts = db.prepare(
      `SELECT p.data AS data FROM message m JOIN part p ON p.message_id = m.id
       WHERE m.session_id = ? AND json_extract(m.data, '$.role') = 'user'
       ORDER BY m.time_created, m.id, p.id LIMIT 8`,
    )
    const sessions: ScannedSession[] = []
    for (const row of rows) {
      const folderPath = stringField(row.directory)
      if (!folderPath) continue
      const parts = firstParts.all(row.id) as Array<{ data: string }>
      const firstPrompt = parts.map((part) => personsText(parseJson(part.data))).find(Boolean) ?? null
      if (!firstPrompt) continue
      const title = stringField(row.title)
      sessions.push({
        source: 'opencode',
        sessionId: row.id,
        path,
        folderPath,
        title: title && !PLACEHOLDER_TITLE.test(title) ? title : null,
        firstPrompt,
        startedAt: Number(row.created) || 0,
        updatedAt: Number(row.updated) || Number(row.created) || 0,
        size: Number(row.size) || 0,
      })
    }
    return sessions.sort((a, b) => b.updatedAt - a.updatedAt)
  } finally {
    db.close()
  }
}

/** A session's whole history, in the chat's vocabulary. */
export async function readOpencodeSession(session: ScannedSession): Promise<ImportedConversation> {
  const db = await openDatabase(session.path)
  const builder = new ImportedTranscriptBuilder(session.updatedAt)
  try {
    const rows = db
      .prepare(
        `SELECT m.id AS id, m.data AS message, m.time_created AS at, p.data AS part
         FROM message m LEFT JOIN part p ON p.message_id = m.id
         WHERE m.session_id = ?
         ORDER BY m.time_created, m.id, p.id`,
      )
      .iterate(session.sessionId) as Iterable<{ id: string; message: string; at: number; part: string | null }>
    // A person's message can be split over several text parts, so its words
    // are gathered until the next message begins.
    let prompt: { text: string[]; at: number } | null = null
    let lastMessage: string | null = null
    let fromPerson = false
    const flushPrompt = () => {
      if (prompt) builder.userMessage(prompt.text.join('\n\n'), prompt.at)
      prompt = null
    }
    for (const row of rows) {
      if (row.id !== lastMessage) {
        flushPrompt()
        lastMessage = row.id
        fromPerson = parseJson(row.message)?.role === 'user'
        if (fromPerson) prompt = { text: [], at: Number(row.at) }
      }
      const part = row.part ? parseJson(row.part) : null
      if (!part) continue
      if (fromPerson) {
        const text = personsText(part)
        if (text) prompt?.text.push(text)
        continue
      }
      const at = recordTime(asRecord(part.time)?.start) ?? Number(row.at)
      if (part.type === 'text' && typeof part.text === 'string' && part.synthetic !== true)
        builder.assistantText(part.text, at)
      else if (part.type === 'reasoning' && typeof part.text === 'string') builder.reasoning(part.text, at)
      else if (part.type === 'tool') addTool(builder, part, at)
    }
    flushPrompt()
  } finally {
    db.close()
  }
  return builder.finish(session.title)
}

function addTool(builder: ImportedTranscriptBuilder, part: Record<string, unknown>, at: number): void {
  const callId = stringField(part.callID) ?? stringField(part.id)
  const name = stringField(part.tool)
  if (!callId || !name) return
  const state = asRecord(part.state)
  const input = asRecord(state?.input) ?? {}
  const shell = name === 'bash'
  builder.toolStarted(
    {
      toolUseId: callId,
      toolCallId: callId,
      // not-copy: This is the name of the shell tool, which the transcript's tool cards match on, not words.
      tool: shell ? 'Bash' : name,
      // not-copy: This is the name of the shell tool, which the transcript's tool cards match on, not words.
      name: shell ? 'Bash' : name,
      kind: inferConversationToolKind(name),
      input: (typeof input.filePath === 'string' ? { ...input, path: input.filePath } : input) as ConversationJsonValue,
    },
    at,
  )
  const status = stringField(state?.status)
  if (status !== 'completed' && status !== 'error') return
  const failed = status === 'error'
  const output = failed ? state?.error : state?.output
  const end = recordTime(asRecord(state?.time)?.end) ?? at
  builder.toolOutput(
    {
      toolUseId: callId,
      toolCallId: callId,
      output: typeof output === 'string' ? output : JSON.stringify(output ?? ''),
      status: failed ? 'error' : 'ok',
      isError: failed,
    },
    end,
  )
}

/** The words of a part that the person wrote: a text part that OpenCode did not add itself. */
function personsText(part: Record<string, unknown> | null): string | null {
  if (part?.type !== 'text' || part.synthetic === true || part.ignored === true) return null
  return stringField(part.text)
}

function parseJson(text: string): Record<string, unknown> | null {
  try {
    return asRecord(JSON.parse(text))
  } catch {
    return null
  }
}
