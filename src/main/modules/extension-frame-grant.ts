// What an extension's frame calls are held to, read as things stand now, and
// pinned to the document the frame was drawn from.
//
// - As things stand now: the permissions of the extension's approval, while
//   it is installed, approved and switched on, not what the server loaded
//   when it started. An extension installed and approved during the session
//   is served at once; one switched off, uninstalled or revoked is refused at
//   the next call. An uninstall forgets the approval (extension-approvals.ts),
//   so an approval on record means the extension is installed. Only `ui` and
//   `worker` extensions have surfaces.
// - Pinned: when the server builds a frame's document (`extension.frame`) it
//   records what the approval held then, under the document's hash, and each
//   call names the document it came from. A call is held to the intersection
//   of the two. When the approval now holds more than the document was built
//   under (an update asked for more, and was approved while the frame stayed
//   open), the frame is `outdated`: its calls are refused, and the client
//   draws the surface again from the extension as it is now. A document this
//   server did not build, or no longer remembers, is outdated too.
// - Runnable: approval and its switch are not enough. A kill, a folder whose
//   files no longer match (its signature, its approval's fingerprint), or one
//   gone or no longer valid, keeps the approval on record, so each call also
//   asks how the extension stands now (`standing`, the server's discovery):
//   runnable, its folder still there, and its version not on the kill list as
//   it is on disk now (the copy in memory is checked against the file at
//   every call, so a kill applies before the discovery hears of it). A frame
//   of an extension that stops being runnable loses its pins: should it run
//   again, its surfaces are drawn again first.
// - Its files now: discovery's standing is read once per change it hears of,
//   and a change deep in an installed folder can go unheard. So each call
//   also takes the folder's content digest and compares it with the one
//   discovery judged. A match is trusted for two seconds, and on macOS for as
//   long as a watch on the folder hears nothing, up to thirty seconds. When they
//   differ, discovery reads the folder again (`refresh`) and the call is
//   judged by that reading, so an extension whose files stopped matching its approval
//   is refused at once.

import { existsSync, statSync, watch, type FSWatcher } from 'node:fs'
import { join } from 'node:path'

import { findKilled } from '../../../packages/extension-sdk/src/catalogue'
import { killListCachePath, readKillListCacheSync } from '../../server/extensions/catalogue/catalogue-files'
import { extensionContentSync } from './module-signature'
import { EXTENSION_MANIFEST_FILENAME } from '../../shared/modules/third-party-manifest'
import { moduleEnablementPath, readModuleOverridesSync } from '../module-host/enablement-store'
import type { ExtensionApprovalRecord } from './extension-approvals'

/** What a frame's calls are held to: null when the extension is not served; `outdated` to draw it again. */
export type ExtensionFrameGrant = { grant: readonly string[]; outdated: boolean } | null

const MAX_PINS = 1024
type Pin = { moduleId: string; permissions: readonly string[] }
const pins = new Map<string, Pin>()

/** Record what an extension's approval held when the document `hash` was built for it. */
export function pinExtensionFrame(hash: string, moduleId: string, permissions: readonly string[]): void {
  pins.delete(hash)
  pins.set(hash, { moduleId, permissions: [...permissions] })
  while (pins.size > MAX_PINS) pins.delete(pins.keys().next().value!)
}

/** Forget every document built for `moduleId`: its open frames are drawn again before they are served. */
export function dropExtensionFramePins(moduleId: string): void {
  for (const [hash, pin] of pins) if (pin.moduleId === moduleId) pins.delete(hash)
}

/** How an installed extension stands now, as the server's discovery reads it. */
export type ExtensionFrameStanding = {
  /** Not killed, its signature and files good, approved as it is now (`isExtensionRunnable`). */
  runnable: boolean
  version: string
  /** The folder it runs from. */
  moduleRoot: string
  /** The content digest of its folder when discovery judged it; undefined when it could not be read. */
  contentDigest: string | undefined
  /** A development folder: its files are walked as a development folder's are. */
  development: boolean
}

/** How long a folder's matching content digest is trusted before it is taken again. */
const FOLDER_DIGEST_TTL_MS = 2_000
/**
 * How long it is trusted while a watch on the folder has heard nothing since
 * it was taken. The system starts a watch a moment after it is asked to, so a
 * digest earns this only when it was taken two seconds or more after its watch
 * was made: a change in that first moment is caught by that digest, as
 * promptly as with no watch. The system also drops events while it restarts
 * its watch, and this time limit is what catches a change lost that way.
 */
const WATCHED_FOLDER_DIGEST_TTL_MS = 30_000
const MAX_WATCHED_FOLDERS = 64

/**
 * Starts watching `root` and everything in it. It calls `changed` on any
 * change and `failed` when the watch ends, and answers how to stop it, or null
 * when the folder cannot be watched.
 */
type FolderWatch = (root: string, changed: () => void, failed: () => void) => (() => void) | null

const systemFolderWatch: FolderWatch = (root, changed, failed) => {
  let watcher: FSWatcher
  try {
    watcher = watch(root, { recursive: true, persistent: false }, changed)
  } catch {
    return null
  }
  watcher.on('error', failed)
  return () => watcher.close()
}
/**
 * Folders are watched only on macOS, whose recursive watch is the system's
 * own. Elsewhere a recursive watch is either pieced together from one watch
 * for each folder, which can miss a change in a folder made after it started,
 * or holds the folder open so that it cannot be removed. There the digest is
 * taken again every two seconds, as it always was.
 */
const platformFolderWatch = (): FolderWatch | null => (process.platform === 'darwin' ? systemFolderWatch : null)
let folderWatch = platformFolderWatch()
const matchedAt = new Map<string, { digest: string; at: number; watched: boolean }>()
const folderWatches = new Map<string, { stop: () => void; since: number }>()

/** Tests choose how folders are watched, given the system's watch; with no choice, as this platform does. */
export function __setFolderWatchForTest(choose?: (system: FolderWatch) => FolderWatch | null): void {
  for (const root of [...folderWatches.keys()]) unwatchFolder(root)
  matchedAt.clear()
  folderWatch = choose ? choose(systemFolderWatch) : platformFolderWatch()
}

/** Anything heard in the folder: its digest is trusted for two seconds from when it was taken, as without a watch. */
function folderChanged(root: string): void {
  const taken = matchedAt.get(root)
  if (taken) taken.watched = false
}

function unwatchFolder(root: string): void {
  folderWatches.get(root)?.stop()
  folderWatches.delete(root)
  folderChanged(root)
}

/** Watch `root` and everything in it, from `now` if it is not watched yet; answers when its watch was made, or null when it is not watched. */
function watchFolder(root: string, now: number): number | null {
  const kept = folderWatches.get(root)
  if (kept) return kept.since
  const stop = folderWatch?.(
    root,
    () => folderChanged(root),
    () => unwatchFolder(root),
  )
  if (!stop) return null
  folderWatches.set(root, { stop, since: now })
  while (folderWatches.size > MAX_WATCHED_FOLDERS) unwatchFolder(folderWatches.keys().next().value!)
  return now
}

/** The content digest of `standing`'s folder now, or null when it cannot be read; a match is trusted for a while. */
function digestNow(standing: ExtensionFrameStanding, now = Date.now()): string | null {
  const root = standing.moduleRoot
  const cached = matchedAt.get(root)
  if (cached && cached.digest === standing.contentDigest) {
    const trustedFor = cached.watched ? WATCHED_FOLDER_DIGEST_TTL_MS : FOLDER_DIGEST_TTL_MS
    if (now - cached.at < trustedFor) return cached.digest
  }
  // Asked for before the folder is read, and trusted only once it is old
  // enough to have started.
  const since = watchFolder(root, now)
  const watched = since !== null && now - since >= FOLDER_DIGEST_TTL_MS
  const content = extensionContentSync(root, { development: standing.development })
  const digest = content.ok ? content.fingerprint : null
  if (digest === null) matchedAt.delete(root)
  else matchedAt.set(root, { digest, at: now, watched })
  return digest
}

/** The file's identity on disk, which any write changes, by this process or by hand; null when it cannot be told. */
function fileIdentity(path: string): string | null {
  try {
    const info = statSync(path, { throwIfNoEntry: false })
    return info ? `${info.ino}:${info.size}:${info.mtimeMs}:${info.ctimeMs}` : 'absent'
  } catch {
    return null
  }
}

/** `read` of the file at `path`, served from memory until the file on disk changes. */
function keptFile<T>(path: string, read: () => T): () => T {
  let identity: string | null = null
  let value: T
  return () => {
    // Taken before the read: a write that lands during the read is read again at the next call.
    const now = fileIdentity(path)
    if (now === null || now !== identity) {
      value = read()
      identity = now
    }
    return value
  }
}

export function createExtensionFrameGrant(options: {
  /** The approvals as they stand now (`createExtensionApprovalReader`). */
  approvals: () => ReadonlyMap<string, ExtensionApprovalRecord>
  dataDir: string
  /** How the extension stands now, as discovery read it; undefined when no folder holds it. */
  standing: (moduleId: string) => ExtensionFrameStanding | undefined
  /** Discovery's reading of the extension is behind its folder: read it again. */
  refresh: (moduleId: string) => void
}): (moduleId: string, frame: string) => ExtensionFrameGrant {
  const killList = keptFile(killListCachePath(options.dataDir), () => readKillListCacheSync(options.dataDir))
  const overrides = keptFile(moduleEnablementPath(options.dataDir), () => readModuleOverridesSync(options.dataDir))
  const runnableNow = (moduleId: string): boolean => {
    let standing = options.standing(moduleId)
    if (!standing?.runnable) return false
    if (!existsSync(join(standing.moduleRoot, EXTENSION_MANIFEST_FILENAME))) return false
    let digest = digestNow(standing)
    if (digest !== standing.contentDigest) {
      // Its files changed since discovery judged them: judged again from the folder as it is.
      options.refresh(moduleId)
      standing = options.standing(moduleId)
      if (!standing?.runnable) return false
      digest = digestNow(standing)
      if (digest === null || digest !== standing.contentDigest) return false
    }
    return findKilled(killList(), moduleId, standing.version) === null
  }
  return (moduleId, frame) => {
    const record = options.approvals().get(moduleId)
    if (!record || (record.access.tier !== 'ui' && record.access.tier !== 'worker')) return null
    if (!runnableNow(moduleId)) {
      dropExtensionFramePins(moduleId)
      return null
    }
    let switchedOff = false
    try {
      switchedOff = overrides()[moduleId] === false
    } catch {
      // Unreadable switches: the extension's own default, which is on.
    }
    if (switchedOff) return null
    const now = record.access.permissions
    const pin = pins.get(frame)
    if (!pin || pin.moduleId !== moduleId) return { grant: [], outdated: true }
    return {
      grant: now.filter((permission) => pin.permissions.includes(permission)),
      outdated: now.some((permission) => !pin.permissions.includes(permission)),
    }
  }
}
