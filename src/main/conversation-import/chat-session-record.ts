import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'

import { writeFileAtomic } from '../../server/platform/atomic-file'

// The OpenCode and Grok sessions that BuildDog's own chats have run, kept in
// the data folder. Claude Code and Codex mark each session that BuildDog ran
// in the session's own file, so the import can leave those out. OpenCode and
// Grok do not, and OpenCode keeps BuildDog's sessions in the same database as
// the person's. Without this record, a chat that was deleted, or an earlier
// session of a chat that still exists, would come back in the import as a
// conversation from outside BuildDog. Ids are only added.

/** The file in the data folder. */
export const CHAT_SESSIONS_FILE = 'agent-chat-sessions.json'

/** The chat providers whose sessions the record keeps. */
export const RECORDED_CHAT_PROVIDERS: readonly string[] = ['opencode-agent', 'grok-agent']

export type ChatSessionRecord = {
  /** Keep a session that one of BuildDog's chats has run. */
  note: (sessionId: string) => void
  /** Every session kept so far. */
  ids: () => Promise<ReadonlySet<string>>
}

export function createChatSessionRecord(dataDir: () => string): ChatSessionRecord {
  let held: Promise<Set<string>> | null = null
  let writing: Promise<void> = Promise.resolve()
  const load = () =>
    (held ??= readFile(join(dataDir(), CHAT_SESSIONS_FILE), 'utf8')
      .then((text) => {
        const ids = (JSON.parse(text) as { ids?: unknown }).ids
        return new Set(Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : [])
      })
      .catch(() => new Set<string>()))
  return {
    note(sessionId) {
      const id = sessionId.trim()
      if (!id) return
      writing = writing
        .then(async () => {
          const ids = await load()
          if (ids.has(id)) return
          ids.add(id)
          await mkdir(dataDir(), { recursive: true })
          await writeFileAtomic(
            join(dataDir(), CHAT_SESSIONS_FILE),
            `${JSON.stringify({ version: 1, ids: [...ids] })}\n`,
          )
        })
        .catch(() => undefined)
    },
    ids: async () => {
      await writing
      return load()
    },
  }
}
