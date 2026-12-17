import { mkdir, readdir, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import type { ConversationImageAttachment } from '../../shared/conversation-runtime'
import type { ScheduledAgentFile } from '../../shared/scheduled-agents'
import { isRecord } from '../../shared/records'

// The pictures and files a scheduled agent keeps. They live on the machine
// that runs the schedule, in its data folder, beside its schedules:
// `<data dir>/scheduled-agents/<schedule id>/attachments/<attachment id>/<name>`.
// A run reads them from there. Its first message carries each picture as an
// image, which the chat copies into its own store, and each file by the path
// of the kept copy, which the run's agent reads there.
//
// The record names each one by its id, name and kind (`ScheduledAgentFile`).
// The path is always made here from the ids, never read from a record, so a
// record cannot name a file outside the folder.
//
// A schedule's folder goes when the schedule is deleted, and an attachment's
// when an edit drops it. A folder that no schedule names any more (a one-time
// schedule closes itself once it has run, and a stop can cut a save short) is
// swept once nothing has used it for a week. A run touches its schedule's
// folder, so the files that a one-time run's chat was given outlast its
// schedule by that week.

export const SCHEDULED_AGENTS_DIRNAME = 'scheduled-agents'
const ATTACHMENTS_DIRNAME = 'attachments'
/** How long a folder that no schedule names is kept after it was last used. */
const ORPHAN_KEEP_MS = 7 * 24 * 60 * 60 * 1000
/** What a schedule's or an attachment's id must look like to name a folder. */
const SAFE_ID = /^[A-Za-z0-9_-]{1,100}$/u
const MAX_NAME_CHARS = 200

/** A picture or file to keep, with its bytes. */
export type ScheduledAttachmentBytes = Omit<ScheduledAgentFile, 'id' | 'byteLength'> & { bytes: Buffer }

/** What a run sends: the pictures as images, and the files by their kept paths. */
export type ScheduledRunAttachments =
  { ok: true; pictures: ConversationImageAttachment[]; files: string[] } | { ok: false; missing: string }

export type ScheduledAttachments = {
  /** Write these for a schedule, each under its own id. What was written is removed again if one fails. */
  write(scheduleId: string, entries: ReadonlyArray<ScheduledAgentFile & { bytes: Buffer }>): Promise<void>
  /** Where a kept one lies on this disk; null for ids that cannot name a folder. */
  pathOf(scheduleId: string, attachment: Pick<ScheduledAgentFile, 'id' | 'name'>): string | null
  /** Read them for a run, and mark the schedule's folder as used now. */
  forRun(scheduleId: string, attachments: readonly ScheduledAgentFile[]): Promise<ScheduledRunAttachments>
  /** Delete these of a schedule's. */
  remove(scheduleId: string, ids: readonly string[]): Promise<void>
  /** Delete everything a schedule keeps. */
  removeSchedule(scheduleId: string): Promise<void>
  /** Delete the folders of schedules not in `keep` that nothing has used for a week. */
  prune(keep: ReadonlySet<string>): Promise<void>
}

/** A file name that names one file in its own folder: no folders, no leading dots, not too long. */
export function keptFileName(name: string): string {
  const last = name.split(/[\\/]/u).pop() ?? ''
  // eslint-disable-next-line no-control-regex
  const plain = last
    .replace(/[\u0000-\u001f<>:"|?*]/gu, '_')
    .replace(/^\.+/u, '')
    .trim()
  if (!plain) return 'file'
  if (plain.length <= MAX_NAME_CHARS) return plain
  const dot = plain.lastIndexOf('.')
  const extension = dot > 0 && plain.length - dot <= 16 ? plain.slice(dot) : ''
  return plain.slice(0, MAX_NAME_CHARS - extension.length) + extension
}

/** A stored record's attachments, held to what this store would have written; anything else is dropped. */
export function readScheduledAgentFiles(value: unknown): ScheduledAgentFile[] {
  if (!Array.isArray(value)) return []
  const read: ScheduledAgentFile[] = []
  for (const entry of value) {
    if (!isRecord(entry)) continue
    const { id, name, kind, mediaType, byteLength } = entry
    if (typeof id !== 'string' || !SAFE_ID.test(id)) continue
    if (typeof name !== 'string' || !name) continue
    if (kind !== 'picture' && kind !== 'file') continue
    if (typeof mediaType !== 'string' || typeof byteLength !== 'number' || !Number.isFinite(byteLength)) continue
    if (read.some((other) => other.id === id)) continue
    read.push({ id, name, kind, mediaType, byteLength })
  }
  return read
}

export function createScheduledAttachments(options: { dataDir: string; now?: () => number }): ScheduledAttachments {
  const root = join(options.dataDir, SCHEDULED_AGENTS_DIRNAME)
  const now = options.now ?? Date.now
  const scheduleFolder = (scheduleId: string) => (SAFE_ID.test(scheduleId) ? join(root, scheduleId) : null)
  const attachmentFolder = (scheduleId: string, id: string) => {
    const folder = scheduleFolder(scheduleId)
    return folder && SAFE_ID.test(id) ? join(folder, ATTACHMENTS_DIRNAME, id) : null
  }
  const pathOf: ScheduledAttachments['pathOf'] = (scheduleId, attachment) => {
    const folder = attachmentFolder(scheduleId, attachment.id)
    return folder ? join(folder, keptFileName(attachment.name)) : null
  }
  const remove: ScheduledAttachments['remove'] = async (scheduleId, ids) => {
    for (const id of ids) {
      const folder = attachmentFolder(scheduleId, id)
      if (folder) await rm(folder, { recursive: true, force: true }).catch(() => undefined)
    }
  }
  const touch = async (scheduleId: string) => {
    const folder = scheduleFolder(scheduleId)
    if (!folder) return
    const at = new Date(now())
    await utimes(folder, at, at).catch(() => undefined)
  }

  return {
    async write(scheduleId, entries) {
      const written: string[] = []
      try {
        for (const entry of entries) {
          const folder = attachmentFolder(scheduleId, entry.id)
          const path = pathOf(scheduleId, entry)
          // not-copy: only a caller that made a bad id can raise this, and the service words it.
          if (!folder || !path) throw new Error(`Cannot keep "${entry.name}" under that id.`)
          await mkdir(folder, { recursive: true, mode: 0o700 })
          written.push(entry.id)
          await writeFile(path, entry.bytes, { mode: 0o600 })
        }
        await touch(scheduleId)
      } catch (error) {
        await remove(scheduleId, written)
        throw error
      }
    },
    pathOf,
    async forRun(scheduleId, attachments) {
      const pictures: ConversationImageAttachment[] = []
      const files: string[] = []
      for (const attachment of attachments) {
        const path = pathOf(scheduleId, attachment)
        const bytes = path ? await readFile(path).catch(() => null) : null
        if (!path || !bytes) return { ok: false, missing: attachment.name }
        if (attachment.kind === 'picture')
          pictures.push({
            id: attachment.id,
            mediaType: attachment.mediaType,
            dataBase64: bytes.toString('base64'),
            name: attachment.name,
            byteLength: bytes.length,
          })
        else files.push(path)
      }
      if (attachments.length > 0) await touch(scheduleId)
      return { ok: true, pictures, files }
    },
    remove,
    async removeSchedule(scheduleId) {
      const folder = scheduleFolder(scheduleId)
      if (folder) await rm(folder, { recursive: true, force: true }).catch(() => undefined)
    },
    async prune(keep) {
      let folders: string[]
      try {
        folders = await readdir(root)
      } catch {
        return
      }
      for (const scheduleId of folders) {
        if (keep.has(scheduleId)) continue
        const folder = join(root, scheduleId)
        try {
          if (now() - (await stat(folder)).mtimeMs < ORPHAN_KEEP_MS) continue
          await rm(folder, { recursive: true, force: true })
        } catch {
          // Gone already, or not ours to read.
        }
      }
    },
  }
}
