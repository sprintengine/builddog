import { createReadStream, createWriteStream } from 'node:fs'
import { open, rm, stat } from 'node:fs/promises'
import { pipeline } from 'node:stream/promises'
import { promisify } from 'node:util'
import { gunzip, gzip } from 'node:zlib'

import {
  isConversationHighlightColor,
  parseConversationWireEvent,
} from '../../../packages/conversation-protocol/src/public'
import {
  isStudioAgentSurfaceId,
  STUDIO_CHAT_TRANSFER_MAX_BYTES,
  STUDIO_MAX_ATTACHMENT_BYTES,
} from '../../../packages/studio-protocol/src/public'
import type { ConversationEvent } from '../../shared/conversation-runtime'
import type { WorkspaceHighlight } from '../../shared/workspace'
import { copy } from '../../shared/copy'
import { ChatTransferError, type PackedWork } from './transfer-git'
import { MAX_CHAT_ARTIFACTS, parseMovedArtifacts, type MovedArtifact } from '../artifacts/artifacts'
import { parseMovedPullRequests, type MovedPullRequest } from '../pull-requests/pull-request-record'
import { parseMovedSurfaces, type MovedSurface } from '../agent-surfaces/agent-surfaces'
import { isRecord } from '../../shared/records'

// What travels between two machines, as one file: the length of the
// manifest, the manifest (JSON, gzipped), the attached files one after the
// other, then the git bundle as it is.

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
  /** What the chat's agent saved under a name; absent from a chat that has none. */
  artifacts?: MovedArtifact[]
  /** The titles of the artifacts that were too large to go with it; absent when there are none. */
  missingArtifacts?: string[]
  /** What the chat's agent drew in it. */
  surfaces: MovedSurface[]
  /** The ids of the surfaces that were too large to go with it; absent when there are none. */
  missingSurfaces?: string[]
  /** The pull requests that the chat opened, with the watches on them. */
  pullRequests: MovedPullRequest[]
  /** The attached files whose bytes are in the package, in their order there, by the path that a message names. */
  files: Array<{ path: string; bytes: number }>
  /** The attached files that the work holds, with their place in it, with forward slashes. */
  inWork: Array<{ path: string; place: string }>
}

/** The largest attached file that moves: the most that a device may attach. */
export const MAX_MOVED_FILE_BYTES = STUDIO_MAX_ATTACHMENT_BYTES
/** The most that a chat's attached files may weigh together. */
export const MAX_MOVED_FILES_BYTES = 100 * 1024 * 1024
export const MAX_MOVED_FILES = 200

/** The most that a manifest may unpack to. */
const MAX_MANIFEST_BYTES = 480 * 1024 * 1024
const HEADER_BYTES = 4

const weightOf = (files: TransferManifest['files']) => files.reduce((total, file) => total + file.bytes, 0)

/**
 * Write a package. `attached` holds the bytes of `manifest.files`, one after
 * the other. When the package would be too large, the last of them stay out.
 */
export async function writeTransferPackage(
  file: string,
  manifest: TransferManifest,
  attached: string,
  bundle: string,
): Promise<number> {
  const files = [...manifest.files]
  const bundleBytes = (await stat(bundle)).size
  let packed: Buffer
  let bytes: number
  for (;;) {
    const json = Buffer.from(JSON.stringify({ ...manifest, files }))
    if (json.length > MAX_MANIFEST_BYTES) throw new ChatTransferError(copy.server.chatTransfer.tooLarge)
    packed = await promisify(gzip)(json)
    bytes = HEADER_BYTES + packed.length + weightOf(files) + bundleBytes
    let over = bytes - STUDIO_CHAT_TRANSFER_MAX_BYTES
    if (over <= 0) break
    if (!files.length) throw new ChatTransferError(copy.server.chatTransfer.tooLarge)
    while (over > 0 && files.length) over -= files.pop()!.bytes
  }
  const header = Buffer.alloc(HEADER_BYTES)
  header.writeUInt32BE(packed.length)
  const handle = await open(file, 'w', 0o600)
  try {
    await handle.writeFile(Buffer.concat([header, packed]))
  } finally {
    await handle.close()
  }
  const attachedBytes = weightOf(files)
  if (attachedBytes > 0)
    await pipeline(createReadStream(attached, { end: attachedBytes - 1 }), createWriteStream(file, { flags: 'a' }))
  await pipeline(createReadStream(bundle), createWriteStream(file, { flags: 'a' }))
  return bytes
}

/**
 * The manifest of a received package, checked, with its bundle written to
 * `bundle`. `filesAt` is where the first attached file starts in the package.
 */
export async function readTransferPackage(
  file: string,
  bundle: string,
): Promise<{ manifest: TransferManifest; filesAt: number }> {
  const handle = await open(file, 'r')
  let filesAt: number
  let start: number
  let manifest: TransferManifest | null = null
  try {
    const header = Buffer.alloc(HEADER_BYTES)
    await handle.read(header, 0, HEADER_BYTES, 0)
    const length = header.readUInt32BE()
    filesAt = HEADER_BYTES + length
    const { size } = await handle.stat()
    if (length === 0 || filesAt > size) throw new Error('short')
    const packed = Buffer.alloc(length)
    await handle.read(packed, 0, length, HEADER_BYTES)
    const json = await promisify(gunzip)(packed, { maxOutputLength: MAX_MANIFEST_BYTES })
    manifest = parseManifest(JSON.parse(json.toString('utf8')))
    start = filesAt + weightOf(manifest?.files ?? [])
    if (start > size) throw new Error('short')
  } catch {
    throw new ChatTransferError(copy.server.chatTransfer.unreadable)
  } finally {
    await handle.close()
  }
  if (!manifest) throw new ChatTransferError(copy.server.chatTransfer.unreadable)
  await rm(bundle, { force: true })
  await pipeline(createReadStream(file, { start }), createWriteStream(bundle, { mode: 0o600 }))
  return { manifest, filesAt }
}

const isText = (value: unknown, max = 400): value is string => typeof value === 'string' && value.length <= max
const isCommit = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{40,64}$/.test(value)

/** Whether a place that a package names is inside the work, and never one that climbs out of it. */
export const isInsideWork = (place: string) => !/^[/\\]|^[A-Za-z]:|(^|[/\\])\.\.([/\\]|$)/u.test(place)

/** The attached files that a package holds, or null when they are not within the limits. */
function parseFiles(value: unknown): TransferManifest['files'] | null {
  if (!Array.isArray(value) || value.length > MAX_MOVED_FILES) return null
  const files: TransferManifest['files'] = []
  for (const file of value) {
    if (!isRecord(file) || !isText(file.path, 4_096) || files.some(({ path }) => path === file.path)) return null
    const { path, bytes } = file
    if (typeof bytes !== 'number' || !Number.isSafeInteger(bytes) || bytes < 0 || bytes > MAX_MOVED_FILE_BYTES)
      return null
    files.push({ path, bytes })
  }
  return weightOf(files) > MAX_MOVED_FILES_BYTES ? null : files
}

function parseManifest(value: unknown): TransferManifest | null {
  if (!isRecord(value) || value.version !== 1) return null
  const { chat, work, subfolder, cameBy, events, attachments } = value
  if (!isRecord(chat) || !isRecord(work) || !isRecord(attachments) || !Array.isArray(events)) return null
  if (!isText(chat.title) || !isText(chat.providerId) || !chat.providerId || !isText(chat.modelId)) return null
  if (!(work.branch === null || (isText(work.branch, 1_000) && work.branch))) return null
  if (!isCommit(work.tip) || !isCommit(work.snapshot) || !isCommit(work.tree)) return null
  if (!isText(subfolder, 4_096) || !isInsideWork(subfolder)) return null
  const files = parseFiles(value.files)
  if (!files || !Array.isArray(value.inWork)) return null
  const missingArtifacts = Array.isArray(value.missingArtifacts)
    ? value.missingArtifacts.filter((title) => isText(title)).slice(0, MAX_CHAT_ARTIFACTS)
    : []
  const missingSurfaces = Array.isArray(value.missingSurfaces)
    ? value.missingSurfaces.filter(isStudioAgentSurfaceId)
    : []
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
    artifacts: parseMovedArtifacts(value.artifacts),
    ...(missingArtifacts.length ? { missingArtifacts } : {}),
    surfaces: parseMovedSurfaces(value.surfaces),
    ...(missingSurfaces.length ? { missingSurfaces } : {}),
    pullRequests: parseMovedPullRequests(value.pullRequests),
    files,
    inWork: value.inWork.flatMap((file) =>
      isRecord(file) && isText(file.path, 4_096) && isText(file.place, 4_096)
        ? [{ path: file.path, place: file.place }]
        : [],
    ),
  }
}
