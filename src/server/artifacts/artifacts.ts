import type {
  StudioArtifact,
  StudioArtifactContent,
  StudioArtifactFormat,
} from '../../../packages/studio-protocol/src/public'
import { copy } from '../../shared/copy'
import { errorMessage } from '../../shared/errors'
import { MAX_VISUAL_SOURCE } from '../../shared/visual-document'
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

/** The most versions kept of one artifact: the oldest go first. */
export const MAX_ARTIFACT_VERSIONS = 40
/** The most artifacts that one chat's agent keeps. */
export const MAX_CHAT_ARTIFACTS = 200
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

type ArtifactRow = { artifact_id: string; title: string; format: StudioArtifactFormat; updated_at: number }
type VersionRow = { artifact_id: string; version: number; at: number; note: string | null }

const keyOf = (chat: ArtifactChat) => JSON.stringify([chat.workspaceId, chat.agentId])

export type Artifacts = ReturnType<typeof createArtifacts>

export function createArtifacts(deps: {
  database: StudioDatabase
  now?: () => number
  log?: (message: string) => void
}) {
  const said = copy.server.artifacts
  const now = deps.now ?? Date.now
  const followers = new Map<string, Set<(artifacts: StudioArtifact[]) => void>>()
  /** Each chat's saves, one after another, so that two at once make two versions. */
  const turns = new Map<string, Promise<unknown>>()

  async function list(chat: ArtifactChat): Promise<StudioArtifact[]> {
    const of = [chat.workspaceId, chat.agentId]
    const [rows, versions] = await Promise.all([
      deps.database.all<ArtifactRow>(
        `SELECT artifact_id, title, format, updated_at FROM artifacts
         WHERE workspace_id = ? AND agent_id = ? ORDER BY updated_at DESC, artifact_id`,
        of,
      ),
      deps.database.all<VersionRow>(
        `SELECT artifact_id, version, at, note FROM artifact_versions
         WHERE workspace_id = ? AND agent_id = ? ORDER BY version DESC`,
        of,
      ),
    ])
    return rows.map((row) => ({
      id: row.artifact_id,
      title: row.title,
      format: row.format,
      versions: versions
        .filter((each) => each.artifact_id === row.artifact_id)
        .map(({ version, at, note }) => ({ version, at, ...(note ? { note } : {}) })),
    }))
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

  function tell(chat: ArtifactChat): void {
    const listening = followers.get(keyOf(chat))
    if (!listening?.size) return
    void list(chat).then(
      (artifacts) => {
        for (const listener of [...listening]) listener(artifacts)
      },
      (error: unknown) => deps.log?.(`[artifacts] a chat's list could not be read: ${errorMessage(error)}`),
    )
  }

  async function saveNow(chat: ArtifactChat, input: ArtifactInput): Promise<ArtifactSaved | ArtifactFailure> {
    const invalid = (message: string): ArtifactFailure => ({ ok: false, code: 'invalid_arguments', message })
    const of = [chat.workspaceId, chat.agentId, input.id]
    const before = await deps.database.get<ArtifactRow>(
      `SELECT artifact_id, title, format, updated_at FROM artifacts
       WHERE workspace_id = ? AND agent_id = ? AND artifact_id = ?`,
      of,
    )
    const title = input.title ?? before?.title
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

    let content: string
    if ('edits' in input) {
      if (!newest?.ok) return { ok: false, code: 'not_found', message: said.noSuchVersion(input.id) }
      if (format === 'picture') return invalid(said.pictureHasNoEdits)
      content = newest.read.content
      for (const [index, { find, replace }] of input.edits.entries()) {
        const at = content.indexOf(find)
        if (at < 0) return invalid(said.editNotFound(index + 1))
        if (content.indexOf(find, at + 1) >= 0) return invalid(said.editNotUnique(index + 1))
        content = content.slice(0, at) + replace + content.slice(at + find.length)
      }
    } else content = input.content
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
        params: [...of, version, at, input.note ?? null, input.mediaType ?? null, content],
      },
      {
        sql: `DELETE FROM artifact_versions
              WHERE workspace_id = ? AND agent_id = ? AND artifact_id = ? AND version <= ?`,
        params: [...of, version - MAX_ARTIFACT_VERSIONS],
      },
    ])
    tell(chat)
    return { ok: true, id: input.id, title, version }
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
      const listening = followers.get(key) ?? new Set()
      followers.set(key, listening)
      // Heard until stopped, a change that comes while the first list is read included.
      let stopped = false
      const heard = (artifacts: StudioArtifact[]) => {
        if (!stopped) listener(artifacts)
      }
      listening.add(heard)
      void list(chat).then(heard, (error: unknown) =>
        deps.log?.(`[artifacts] a chat's list could not be read: ${errorMessage(error)}`),
      )
      return () => {
        stopped = true
        listening.delete(heard)
        if (listening.size === 0 && followers.get(key) === listening) followers.delete(key)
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
