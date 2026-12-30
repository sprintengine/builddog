import {
  isLinkId,
  isStudioArtifactFormat,
  type StudioArtifact,
  type StudioArtifactContent,
  type StudioArtifactFormat,
} from '../../../packages/studio-protocol/src/public'
import { copy } from '../../shared/copy'
import { errorMessage } from '../../shared/errors'
import { isRecord } from '../../shared/records'
import { MAX_VISUAL_SOURCE } from '../../shared/visual-document'
import type { SecretMask } from '../agent-secrets/secret-mask'
import type { StudioDatabase } from '../db/database'

// What chats' agents make and name for the person (`artifact.save`,
// artifact-tools.ts), kept on the server that the chat lives on, and the
// clients that follow a chat's list (`artifacts.*` on the Studio protocol).
//
// An artifact is its chat's: the agent names it with an id of its own, unique
// in its chat, and saves it again under that id to make the next version. Each
// version keeps its whole content, so any two can be looked at side by side.
// Only the agent writes; what the person says about one goes to the agent as a
// message with comments.
//
// What is written here is kept, drawn, and sent to other machines, so the
// secrets that the person saved are taken out of it first, as they are from
// the chat's own record. A picture's bytes stay as they are.

/** What the mask leaves where a secret stood. */
const REDACTED = '[redacted]'
/** The most versions kept of one artifact: the oldest go first. */
export const MAX_ARTIFACT_VERSIONS = 40
/** The most artifacts that one chat's agent keeps. */
export const MAX_CHAT_ARTIFACTS = 200
/** The most that the older versions of one chat's artifacts weigh together, in bytes: past it, the oldest go first. */
export const MAX_OLDER_BYTES = 64 * 1024 * 1024
/** The most of a chat's artifacts that travels with it to another machine. */
const MAX_MOVED_ARTIFACT_BYTES = 32 * 1024 * 1024
/** The most characters of a title, and of a note on a version. */
export const MAX_ARTIFACT_TITLE = 120
export const MAX_ARTIFACT_NOTE = 200
export const MAX_PICTURE_BYTES = 5 * 1024 * 1024
/** The most characters that each written format holds. A page is held to what a chat draws. */
export const MAX_ARTIFACT_CHARS: Record<Exclude<StudioArtifactFormat, 'picture'>, number> = {
  page: MAX_VISUAL_SOURCE,
  document: 512 * 1024,
  diagram: 64 * 1024,
}

export type ArtifactChat = { workspaceId: string; agentId: string }

export type ArtifactInput = {
  id: string
  /** Kept from the version before when left out. */
  title?: string
  format?: StudioArtifactFormat
  note?: string
  mediaType?: string
} & ({ content: string } | { edits: ArtifactEdit[] })

/** One change to the newest version: `find` stands in it exactly once. */
export type ArtifactEdit = { find: string; replace: string }

export type ArtifactFailure = { ok: false; code: 'not_found' | 'invalid_arguments'; message: string }
export type ArtifactSaved = { ok: true; id: string; title: string; version: number }

type ArtifactRow = { artifact_id: string; title: string; format: StudioArtifactFormat }
type VersionRow = { version: number; at: number; note: string | null }

/** One version of an artifact as it travels with its chat to another machine, with what is said of the artifact. */
export type MovedArtifact = {
  id: string
  title: string
  format: StudioArtifactFormat
  updatedAt: number
  version: number
  at: number
  note: string | null
  mediaType: string | null
  content: string
}
type MovedRow = Omit<MovedArtifact, 'id' | 'updatedAt' | 'mediaType'> & {
  artifact_id: string
  updated_at: number
  media_type: string | null
}

/** What came with a chat from another machine, without what no save could have made. */
export function parseMovedArtifacts(value: unknown): MovedArtifact[] {
  if (!Array.isArray(value)) return []
  const whole = (number: unknown): number is number => Number.isSafeInteger(number) && (number as number) >= 0
  const isPictureType = (type: unknown): type is string =>
    typeof type === 'string' && /^image\/[\w.+-]{1,40}$/.test(type)
  const short = (text: unknown): text is string => typeof text === 'string' && text.length <= 400
  return value.slice(0, MAX_CHAT_ARTIFACTS * MAX_ARTIFACT_VERSIONS).flatMap((each): MovedArtifact[] => {
    if (!isRecord(each)) return []
    const { id, title, format, updatedAt, version, at, note, mediaType, content } = each
    if (!isLinkId(id) || !short(title) || !title || !isStudioArtifactFormat(format)) return []
    if (!whole(updatedAt) || !whole(at) || !whole(version) || version < 1 || typeof content !== 'string') return []
    const picture = format === 'picture'
    // Base64 is four characters for each three bytes.
    const longest = picture ? Math.ceil(MAX_PICTURE_BYTES / 3) * 4 : MAX_ARTIFACT_CHARS[format]
    if (!content || content.length > longest || picture !== isPictureType(mediaType)) return []
    return [
      {
        ...{ id, title, format, updatedAt, version, at, content },
        note: short(note) ? note : null,
        mediaType: isPictureType(mediaType) ? mediaType : null,
      },
    ]
  })
}

/** One line of text, cut to a length; undefined for none. */
function line(text: string | undefined, max: number): string | undefined {
  return text?.replace(/\s+/gu, ' ').trim().slice(0, max) || undefined
}

const keyOf = (chat: ArtifactChat) => JSON.stringify([chat.workspaceId, chat.agentId])

export type Artifacts = ReturnType<typeof createArtifacts>

export function createArtifacts(deps: {
  database: StudioDatabase
  now?: () => number
  /** `MAX_OLDER_BYTES`, or less in a test. */
  maxOlderBytes?: number
  /** The secrets that the person saved, which nothing kept here may hold. */
  mask?: Pick<SecretMask, 'text' | 'empty'>
  log?: (message: string) => void
}) {
  const said = copy.server.artifacts
  const now = deps.now ?? Date.now
  const masked = (text: string): string => deps.mask?.text(text) ?? text
  /** What is written of a version, without the person's secrets. */
  const cleaned = <T extends Pick<MovedArtifact, 'title' | 'note' | 'format' | 'content'>>(row: T): T => ({
    ...row,
    title: masked(row.title),
    note: row.note === null ? null : masked(row.note),
    content: row.format === 'picture' ? row.content : masked(row.content),
  })
  /** Who follows each chat, and which of its lists was asked for and told last. */
  const followers = new Map<
    string,
    { listeners: Set<(artifacts: StudioArtifact[]) => void>; asked: number; said: number }
  >()
  /** Each chat's saves, one after another, so that two at once make two versions. */
  const turns = new Map<string, Promise<unknown>>()

  async function list(chat: ArtifactChat): Promise<StudioArtifact[]> {
    // One statement: two reads may go to two readers, on either side of a save.
    const rows = await deps.database.all<ArtifactRow & VersionRow>(
      `SELECT artifact_id, title, format, version, at, note
       FROM artifacts JOIN artifact_versions USING (workspace_id, agent_id, artifact_id)
       WHERE workspace_id = ? AND agent_id = ? ORDER BY updated_at DESC, artifact_id, version DESC`,
      [chat.workspaceId, chat.agentId],
    )
    const artifacts = new Map<string, StudioArtifact>()
    for (const { artifact_id: id, title, format, version, at, note } of rows) {
      const artifact = artifacts.get(id) ?? { id, title, format, versions: [] }
      artifacts.set(id, artifact)
      artifact.versions.push({ version, at, ...(note ? { note } : {}) })
    }
    return [...artifacts.values()]
  }

  async function read(
    chat: ArtifactChat,
    id: string,
    version?: number,
  ): Promise<{ ok: true; read: StudioArtifactContent } | ArtifactFailure> {
    const row = await deps.database.get<{ version: number; content: string; media_type: string | null }>(
      `SELECT version, content, media_type FROM artifact_versions
       WHERE workspace_id = ? AND agent_id = ? AND artifact_id = ? ${version === undefined ? '' : 'AND version = ?'}
       ORDER BY version DESC LIMIT 1`,
      [chat.workspaceId, chat.agentId, id, ...(version === undefined ? [] : [version])],
    )
    if (!row) return { ok: false, code: 'not_found', message: said.noSuchVersion(id, version) }
    return {
      ok: true,
      read: {
        version: row.version,
        content: row.content,
        ...(row.media_type ? { mediaType: row.media_type } : {}),
      },
    }
  }

  /** Reads a chat's list for everyone who follows it. An answer that a later one has overtaken is dropped. */
  function tell(chat: ArtifactChat): void {
    const following = followers.get(keyOf(chat))
    if (!following) return
    const asked = ++following.asked
    void list(chat).then(
      (artifacts) => {
        if (asked < following.said) return
        following.said = asked
        for (const listener of [...following.listeners]) listener(artifacts)
      },
      (error: unknown) => deps.log?.(`[artifacts] a chat's list could not be read: ${errorMessage(error)}`),
    )
  }

  async function saveNow(chat: ArtifactChat, input: ArtifactInput): Promise<ArtifactSaved | ArtifactFailure> {
    const invalid = (message: string): ArtifactFailure => ({ ok: false, code: 'invalid_arguments', message })
    const of = [chat.workspaceId, chat.agentId, input.id]
    const before = await deps.database.get<ArtifactRow>(
      `SELECT artifact_id, title, format FROM artifacts
       WHERE workspace_id = ? AND agent_id = ? AND artifact_id = ?`,
      of,
    )
    // Masked before they are cut, since half a secret would no longer be known for one.
    const title = line(input.title && masked(input.title), MAX_ARTIFACT_TITLE) ?? (before && masked(before.title))
    const note = line(input.note && masked(input.note), MAX_ARTIFACT_NOTE) ?? null
    const format = input.format ?? before?.format
    if (!title || !format) return invalid(said.newNeedsTitleAndFormat(input.id))
    if (before && before.format !== format) return invalid(said.formatStays(input.id, before.format))
    const newest = before ? await read(chat, input.id) : null
    if (!before) {
      const held = await deps.database.get<{ n: number }>(
        'SELECT COUNT(*) AS n FROM artifacts WHERE workspace_id = ? AND agent_id = ?',
        [chat.workspaceId, chat.agentId],
      )
      if ((held?.n ?? 0) >= MAX_CHAT_ARTIFACTS) return invalid(said.tooMany(MAX_CHAT_ARTIFACTS))
    }

    // A picture comes from its file, which gives its type. Words under a picture's id would be one that never draws.
    if (format === 'picture' && !('edits' in input) && !input.mediaType) return invalid(said.pictureNeedsPath)

    let content: string
    if ('edits' in input) {
      if (!newest?.ok) return { ok: false, code: 'not_found', message: said.noSuchVersion(input.id) }
      if (format === 'picture') return invalid(said.pictureHasNoEdits)
      // The agent may still write a secret as it knows it, so both sides of the search are masked alike.
      content = masked(newest.read.content)
      for (const [index, edit] of input.edits.entries()) {
        const find = masked(edit.find)
        const replace = masked(edit.replace)
        const at = content.indexOf(find)
        if (at < 0) return invalid(said.editNotFound(index + 1, content.includes(REDACTED)))
        if (content.indexOf(find, at + 1) >= 0) return invalid(said.editNotUnique(index + 1))
        content = content.slice(0, at) + replace + content.slice(at + find.length)
      }
    } else content = input.content
    // Again after the edits, which can put the two halves of a secret together.
    if (format !== 'picture') content = masked(content)
    if (format !== 'picture' && content.length > MAX_ARTIFACT_CHARS[format])
      return invalid(said.tooLong(MAX_ARTIFACT_CHARS[format]))
    if (!content.trim()) return invalid(said.empty)
    // The same again is no new version, so a repeated call leaves none behind.
    if (newest?.ok && newest.read.content === content && title === before?.title)
      return { ok: true, id: input.id, title, version: newest.read.version }

    const version = (newest?.ok ? newest.read.version : 0) + 1
    const at = now()
    await deps.database.batch([
      {
        sql: `INSERT INTO artifacts (workspace_id, agent_id, artifact_id, title, format, updated_at)
              VALUES (?, ?, ?, ?, ?, ?)
              ON CONFLICT (workspace_id, agent_id, artifact_id)
              DO UPDATE SET title = excluded.title, updated_at = excluded.updated_at`,
        params: [...of, title, format, at],
      },
      {
        sql: `INSERT INTO artifact_versions
              (workspace_id, agent_id, artifact_id, version, at, note, media_type, content)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        params: [...of, version, at, note, input.mediaType ?? null, content],
      },
      {
        sql: `DELETE FROM artifact_versions
              WHERE workspace_id = ? AND agent_id = ? AND artifact_id = ? AND version <= ?`,
        params: [...of, version - MAX_ARTIFACT_VERSIONS],
      },
      {
        sql: `DELETE FROM artifact_versions WHERE rowid IN (
                SELECT id FROM (
                  SELECT v.rowid AS id, SUM(octet_length(v.content)) OVER (ORDER BY v.at DESC, v.rowid DESC) AS held
                  FROM artifact_versions v
                  WHERE v.workspace_id = ? AND v.agent_id = ? AND v.version < (
                    SELECT MAX(version) FROM artifact_versions newest
                    WHERE newest.workspace_id = v.workspace_id AND newest.agent_id = v.agent_id
                      AND newest.artifact_id = v.artifact_id))
                WHERE held > ?)`,
        params: [chat.workspaceId, chat.agentId, deps.maxOlderBytes ?? MAX_OLDER_BYTES],
      },
    ])
    tell(chat)
    return { ok: true, id: input.id, title, version }
  }

  /** What takes out of a fork's copy the secrets that were saved only after its chat's artifacts were. */
  async function forkCleaning(from: ArtifactChat, to: ArtifactChat, until: number) {
    if (!deps.mask || deps.mask.empty) return []
    const rows = await deps.database.all<Omit<MovedRow, 'updated_at' | 'media_type' | 'at'>>(
      `SELECT artifact_id, title, format, version, note, CASE format WHEN 'picture' THEN '' ELSE content END AS content
       FROM artifacts JOIN artifact_versions USING (workspace_id, agent_id, artifact_id)
       WHERE workspace_id = ? AND agent_id = ? AND at <= ?`,
      [from.workspaceId, from.agentId, until],
    )
    return rows.flatMap((row) => {
      const { title, note, content } = cleaned(row)
      const of = [to.workspaceId, to.agentId, row.artifact_id]
      return [
        ...(title === row.title
          ? []
          : [
              {
                sql: `UPDATE artifacts SET title = ? WHERE workspace_id = ? AND agent_id = ? AND artifact_id = ?`,
                params: [title, ...of],
              },
            ]),
        ...(note === row.note
          ? []
          : [
              {
                sql: `UPDATE artifact_versions SET note = ?
                      WHERE workspace_id = ? AND agent_id = ? AND artifact_id = ? AND version = ?`,
                params: [note, ...of, row.version],
              },
            ]),
        ...(content === row.content
          ? []
          : [
              {
                sql: `UPDATE artifact_versions SET content = ?
                      WHERE workspace_id = ? AND agent_id = ? AND artifact_id = ? AND version = ?`,
                params: [content, ...of, row.version],
              },
            ]),
      ]
    })
  }

  return {
    list,
    read,

    /** Save an artifact: a new one, or the next version of the one that has this id. */
    save(chat: ArtifactChat, input: ArtifactInput): Promise<ArtifactSaved | ArtifactFailure> {
      const key = keyOf(chat)
      const run = (turns.get(key) ?? Promise.resolve()).then(() => saveNow(chat, input))
      const settled = run.then(
        () => undefined,
        () => undefined,
      )
      turns.set(key, settled)
      void settled.then(() => {
        if (turns.get(key) === settled) turns.delete(key)
      })
      return run
    },

    /** Follow what a chat has: now, and on each change. Returns the way to stop. */
    follow(chat: ArtifactChat, listener: (artifacts: StudioArtifact[]) => void): () => void {
      const key = keyOf(chat)
      const following = followers.get(key) ?? { listeners: new Set(), asked: 0, said: 0 }
      followers.set(key, following)
      // Its own, so that one listener handed in twice is two followers.
      const heard = (artifacts: StudioArtifact[]) => listener(artifacts)
      following.listeners.add(heard)
      tell(chat)
      return () => {
        following.listeners.delete(heard)
        if (following.listeners.size === 0 && followers.get(key) === following) followers.delete(key)
      }
    },

    /** Give a fork what its chat had saved by the time that it was forked at, so that its cards and its agent have it. */
    async fork(from: ArtifactChat, to: ArtifactChat, until: number): Promise<void> {
      const of = [to.workspaceId, to.agentId, from.workspaceId, from.agentId, until]
      const cleaning = await forkCleaning(from, to, until)
      await deps.database.batch([
        {
          sql: `INSERT OR IGNORE INTO artifact_versions
                (workspace_id, agent_id, artifact_id, version, at, note, media_type, content)
                SELECT ?, ?, artifact_id, version, at, note, media_type, content FROM artifact_versions
                WHERE workspace_id = ? AND agent_id = ? AND at <= ?`,
          params: of,
        },
        {
          sql: `INSERT OR IGNORE INTO artifacts (workspace_id, agent_id, artifact_id, title, format, updated_at)
                SELECT ?, ?, artifact_id, title, format, updated_at FROM artifacts kept
                WHERE workspace_id = ? AND agent_id = ? AND EXISTS (
                  SELECT 1 FROM artifact_versions v WHERE v.workspace_id = kept.workspace_id
                    AND v.agent_id = kept.agent_id AND v.artifact_id = kept.artifact_id AND v.at <= ?)`,
          params: of,
        },
        ...cleaning,
      ])
      tell(to)
    },

    /**
     * All that a chat has, for the machine that it moves to: the newest version
     * of every artifact first, up to `maxBytes`. `missing` has the titles of the
     * artifacts that are not among them in any version.
     */
    async pack(
      chat: ArtifactChat,
      maxBytes = MAX_MOVED_ARTIFACT_BYTES,
    ): Promise<{ packed: MovedArtifact[]; missing: string[] }> {
      const rows = await deps.database.all<MovedRow>(
        `SELECT artifact_id, title, format, updated_at, version, at, note, media_type, content FROM (
           SELECT *, SUM(octet_length(content)) OVER (ORDER BY rank, at DESC) AS held FROM (
             SELECT *, ROW_NUMBER() OVER (PARTITION BY artifact_id ORDER BY version DESC) AS rank
             FROM artifacts JOIN artifact_versions USING (workspace_id, agent_id, artifact_id)
             WHERE workspace_id = ? AND agent_id = ?))
         WHERE held <= ? ORDER BY artifact_id, version`,
        [chat.workspaceId, chat.agentId, maxBytes],
      )
      // The other machine does not know this one's secrets, so they are taken out before it is sent.
      const packed = rows.map(({ artifact_id: id, updated_at: updatedAt, media_type: mediaType, ...row }) =>
        cleaned({ ...row, id, updatedAt, mediaType }),
      )
      const going = new Set(packed.map(({ id }) => id))
      const missing = (await list(chat)).filter(({ id }) => !going.has(id)).map(({ title }) => masked(title))
      return { packed, missing }
    },

    /** Keep what came with a chat that moved here. */
    async unpack(chat: ArtifactChat, moved: readonly MovedArtifact[]): Promise<void> {
      if (!moved.length) return
      const of = [chat.workspaceId, chat.agentId]
      await deps.database.batch(
        moved.map(cleaned).flatMap(({ id, title, format, updatedAt, version, at, note, mediaType, content }) => [
          {
            sql: `INSERT OR IGNORE INTO artifacts (workspace_id, agent_id, artifact_id, title, format, updated_at)
                  VALUES (?, ?, ?, ?, ?, ?)`,
            params: [...of, id, title, format, updatedAt],
          },
          {
            sql: `INSERT OR IGNORE INTO artifact_versions
                  (workspace_id, agent_id, artifact_id, version, at, note, media_type, content)
                  VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            params: [...of, id, version, at, note, mediaType, content],
          },
        ]),
      )
      tell(chat)
    },

    /**
     * Follow the chats that are deleted, and delete what each one's agents had
     * saved. The list of them is short and forgets its oldest, so it can change
     * and stay as long: the newest one says whether there is another.
     */
    sweeper(deleted: () => ReadonlyArray<{ id: string; revision: number }>): () => void {
      let swept: number | undefined
      return () => {
        const chats = deleted()
        const newest = Math.max(-1, ...chats.map((chat) => chat.revision))
        if (newest === swept) return
        swept = newest
        const gone = new Set(chats.map((chat) => chat.id))
        void this.sweep((workspaceId) => gone.has(workspaceId)).catch((error: unknown) =>
          deps.log?.(`[artifacts] deleted chats' artifacts could not be deleted: ${errorMessage(error)}`),
        )
      }
    },

    /** Delete what the agents of chats that are gone had saved. */
    async sweep(isGone: (workspaceId: string) => boolean): Promise<void> {
      const held = await deps.database.all<{ workspace_id: string }>('SELECT DISTINCT workspace_id FROM artifacts')
      const gone = held.map((row) => row.workspace_id).filter(isGone)
      if (gone.length === 0) return
      await deps.database.batch(
        gone.flatMap((workspaceId) => [
          { sql: 'DELETE FROM artifact_versions WHERE workspace_id = ?', params: [workspaceId] },
          { sql: 'DELETE FROM artifacts WHERE workspace_id = ?', params: [workspaceId] },
        ]),
      )
    },
  }
}
