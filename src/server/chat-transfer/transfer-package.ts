import { createReadStream, createWriteStream } from 'node:fs'
import { open, rm, stat } from 'node:fs/promises'
import { pipeline } from 'node:stream/promises'
import { promisify } from 'node:util'
import { gunzip, gzip } from 'node:zlib'

import {
  isConversationHighlightColor,
  parseConversationWireEvent,
} from '../../../packages/conversation-protocol/src/public'
import { STUDIO_CHAT_TRANSFER_MAX_BYTES } from '../../../packages/studio-protocol/src/public'
import type { ConversationEvent } from '../../shared/conversation-runtime'
import type { WorkspaceHighlight } from '../../shared/workspace'
import { copy } from '../../shared/copy'
import { ChatTransferError, type PackedWork } from './transfer-git'
import { isRecord } from '../../shared/records'

// What travels between two machines, as one file: the length of the
// manifest, the manifest (JSON, gzipped), then the git bundle as it is.

export type TransferManifest = {
  version: 1
  chat: {
    title: string
    providerId: string
    modelId: string
    permissionPreset?: string
    permissionMode?: string
    reasoningEffort?: string
    mode?: 'plan' | 'ask'
    fast?: true
    /** The person's own choices for the chat; absent where it follows the default, which each machine has its own of. */
    autoCompact?: boolean
    autoSettle?: boolean
    highlight?: WorkspaceHighlight
    /** The skills that go with every message, by id. */
    skills?: string[]
  }
  work: PackedWork
  /** The chat's folder inside the repository, with forward slashes; empty for its root. */
  subfolder: string
  /** The transfer that brought the chat to the machine it now leaves, when one did. */
  cameBy?: string
  events: ConversationEvent[]
  attachments: Record<string, { mediaType: string; dataBase64: string }>
}

/** The most that a manifest may unpack to. */
const MAX_MANIFEST_BYTES = 480 * 1024 * 1024
const HEADER_BYTES = 4

export async function writeTransferPackage(file: string, manifest: TransferManifest, bundle: string): Promise<number> {
  const json = Buffer.from(JSON.stringify(manifest))
  if (json.length > MAX_MANIFEST_BYTES) throw new ChatTransferError(copy.server.chatTransfer.tooLarge)
  const packed = await promisify(gzip)(json)
  const bytes = HEADER_BYTES + packed.length + (await stat(bundle)).size
  if (bytes > STUDIO_CHAT_TRANSFER_MAX_BYTES) throw new ChatTransferError(copy.server.chatTransfer.tooLarge)
  const header = Buffer.alloc(HEADER_BYTES)
  header.writeUInt32BE(packed.length)
  const handle = await open(file, 'w', 0o600)
  try {
    await handle.writeFile(Buffer.concat([header, packed]))
  } finally {
    await handle.close()
  }
  await pipeline(createReadStream(bundle), createWriteStream(file, { flags: 'a' }))
  return bytes
}

/** The manifest of a received package, checked, with its bundle written to `bundle`. */
export async function readTransferPackage(file: string, bundle: string): Promise<TransferManifest> {
  const handle = await open(file, 'r')
  let start: number
  let manifest: TransferManifest | null = null
  try {
    const header = Buffer.alloc(HEADER_BYTES)
    await handle.read(header, 0, HEADER_BYTES, 0)
    const length = header.readUInt32BE()
    start = HEADER_BYTES + length
    if (length === 0 || start > (await handle.stat()).size) throw new Error('short')
    const packed = Buffer.alloc(length)
    await handle.read(packed, 0, length, HEADER_BYTES)
    const json = await promisify(gunzip)(packed, { maxOutputLength: MAX_MANIFEST_BYTES })
    manifest = parseManifest(JSON.parse(json.toString('utf8')))
  } catch {
    throw new ChatTransferError(copy.server.chatTransfer.unreadable)
  } finally {
    await handle.close()
  }
  if (!manifest) throw new ChatTransferError(copy.server.chatTransfer.unreadable)
  await rm(bundle, { force: true })
  await pipeline(createReadStream(file, { start }), createWriteStream(bundle, { mode: 0o600 }))
  return manifest
}

const isText = (value: unknown, max = 400): value is string => typeof value === 'string' && value.length <= max
const isCommit = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{40,64}$/.test(value)

function parseManifest(value: unknown): TransferManifest | null {
  if (!isRecord(value) || value.version !== 1) return null
  const { chat, work, subfolder, cameBy, events, attachments } = value
  if (!isRecord(chat) || !isRecord(work) || !isRecord(attachments) || !Array.isArray(events)) return null
  if (!isText(chat.title) || !isText(chat.providerId) || !chat.providerId || !isText(chat.modelId)) return null
  if (!(work.branch === null || (isText(work.branch, 1_000) && work.branch))) return null
  if (!isCommit(work.tip) || !isCommit(work.snapshot) || !isCommit(work.tree)) return null
  // A folder inside the worktree, and never one that climbs out of it.
  if (!isText(subfolder, 4_096) || /^[/\\]|^[A-Za-z]:|(^|[/\\])\.\.([/\\]|$)/u.test(subfolder)) return null
  const parsed: ConversationEvent[] = []
  for (const event of events) {
    const read = parseConversationWireEvent(event)
    if (!read) return null
    parsed.push(read as ConversationEvent)
  }
  const marked = isRecord(chat.highlight) ? chat.highlight : null
  const color = marked && isConversationHighlightColor(marked.color) ? marked.color : null
  const highlight = marked && (marked.starred === true || color) ? { starred: marked.starred === true, color } : null
  const pictures: TransferManifest['attachments'] = {}
  for (const [ref, picture] of Object.entries(attachments))
    if (isRecord(picture) && isText(picture.mediaType) && typeof picture.dataBase64 === 'string')
      pictures[ref] = { mediaType: picture.mediaType, dataBase64: picture.dataBase64 }
  return {
    version: 1,
    chat: {
      title: chat.title,
      providerId: chat.providerId,
      modelId: chat.modelId,
      ...(isText(chat.permissionPreset) ? { permissionPreset: chat.permissionPreset } : {}),
      ...(isText(chat.permissionMode) ? { permissionMode: chat.permissionMode } : {}),
      ...(isText(chat.reasoningEffort) ? { reasoningEffort: chat.reasoningEffort } : {}),
      ...(chat.mode === 'plan' || chat.mode === 'ask' ? { mode: chat.mode } : {}),
      ...(chat.fast === true ? { fast: true as const } : {}),
      ...(typeof chat.autoCompact === 'boolean' ? { autoCompact: chat.autoCompact } : {}),
      ...(typeof chat.autoSettle === 'boolean' ? { autoSettle: chat.autoSettle } : {}),
      ...(highlight ? { highlight } : {}),
      ...(Array.isArray(chat.skills) ? { skills: chat.skills.filter((id) => isText(id)) } : {}),
    },
    work: { branch: work.branch as string | null, tip: work.tip, snapshot: work.snapshot, tree: work.tree },
    subfolder,
    ...(isText(cameBy) ? { cameBy } : {}),
    events: parsed,
    attachments: pictures,
  }
}
