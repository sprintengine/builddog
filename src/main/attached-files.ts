/**
 * Files attached to a message by path: which ones the app may open, the
 * operating system's picture of each, and the open itself.
 *
 * A composer shows a file dropped, picked or pasted into it as a card, and a
 * click on the card opens the file in the app the system picks for it. That is
 * `shell.openPath`, which will just as happily start a program, so main opens
 * only what was attached and only what is shown rather than run:
 *
 * - **Attached.** The preload registers a path when it reads one off a real
 *   `File` the person dropped, picked or pasted (`webUtils.getPathForFile`,
 *   which answers nothing for a `File` a page built itself), so a renderer
 *   cannot name an arbitrary path into the list. The list outlives a restart —
 *   a draft and the transcript both keep their cards — and keeps the most
 *   recently attached few hundred. A path not on it is not looked at at all:
 *   not stat'ed, not drawn, not opened.
 * - **Shown, not run.** Only a kind on the allowlist (`opensInDefaultApp`)
 *   opens, judged by name and, for a link, by what it resolves to. Everything
 *   else is only revealed.
 *
 * Thumbnails come from `nativeImage.createThumbnailFromPath` — Quick Look on
 * macOS, the shell's thumbnail cache on Windows; Linux has none, and there the
 * card keeps its type glyph. Each is small, bounded in time, skipped for huge
 * files and for network paths on Windows, and cached by path, size and
 * modification time.
 */
import { readFileSync } from 'fs'
import { readFile, realpath, stat, writeFile } from 'fs/promises'
import { isAbsolute, join } from 'path'

import { PASTED_TEXT_NAME } from '../shared/long-paste'
import { writeFileAtomicSync } from '../server/platform/atomic-file'

import {
  isNetworkPath,
  opensAsDocumentPackage,
  opensInDefaultApp,
  MAX_ATTACHED_FILE_READ_BYTES,
  type AttachedFileBytes,
  type AttachedFilePreview,
} from '../shared/attached-files'
import { copy } from '../shared/copy'

const FILE_NAME = 'attached-files.json'
/** Paths remembered across restarts, the most recently attached kept. */
export const MAX_ATTACHED_FILES = 500
/** The edge of the square the system draws a thumbnail into, in device pixels. */
export const THUMBNAIL_SIZE = 128
/** How long a thumbnail may take before the card settles for its glyph. */
export const THUMBNAIL_TIMEOUT_MS = 4_000
/** Past this, a file is not handed to the thumbnailer at all. */
export const MAX_THUMBNAIL_SOURCE_BYTES = 256 * 1024 * 1024
/** Thumbnails kept in memory. */
export const MAX_CACHED_THUMBNAILS = 96
// Quick Look and the Windows shell both start a reader per request; a drop of
// thirty files should not start thirty at once.
export const THUMBNAIL_CONCURRENCY = 2
/** How long after a change the list is written: a drop of thirty files is one write. */
export const REGISTRY_WRITE_DELAY_MS = 250
const MAX_PATH_LENGTH = 4096

/** A path as it may come over IPC: absolute, bounded, no control characters. */
export function isAttachablePath(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= MAX_PATH_LENGTH &&
    !/[\u0000-\u001f]/u.test(value) &&
    (isAbsolute(value) || /^[A-Za-z]:[\\/]/.test(value) || value.startsWith('\\\\'))
  )
}

export type AttachedFileRegistryDeps = {
  resolveUserDataDir: () => string
  limit?: number
  /** How long a change waits before it is written; tests pass 0 and flush. */
  writeDelayMs?: number
}

/**
 * The paths the person attached, newest last. Read once from disk on first
 * use; written a moment after it changes, so a drop of many files is one
 * write, and at once by `flush` (the app calls it as it quits). A store that
 * cannot be read starts empty — the worst that costs is a card from before
 * that only reveals its file.
 */
export function createAttachedFileRegistry(deps: AttachedFileRegistryDeps) {
  const limit = deps.limit ?? MAX_ATTACHED_FILES
  const delay = deps.writeDelayMs ?? REGISTRY_WRITE_DELAY_MS
  let paths: Set<string> | null = null
  let pendingWrite: ReturnType<typeof setTimeout> | null = null

  const filePath = () => join(deps.resolveUserDataDir(), FILE_NAME)

  function load(): Set<string> {
    if (paths) return paths
    paths = new Set()
    try {
      const raw: unknown = JSON.parse(readFileSync(filePath(), 'utf8'))
      const list = raw && typeof raw === 'object' ? (raw as { paths?: unknown }).paths : null
      if (Array.isArray(list)) for (const entry of list.slice(-limit)) if (isAttachablePath(entry)) paths.add(entry)
    } catch {
      // Absent or unreadable: nothing attached yet, as far as this run knows.
    }
    return paths
  }

  function save(): void {
    pendingWrite = null
    try {
      writeFileAtomicSync(filePath(), `${JSON.stringify({ paths: [...load()] })}\n`)
    } catch {
      // Kept in memory for this run; only a restart forgets it.
    }
  }

  function scheduleSave(): void {
    if (pendingWrite) return
    pendingWrite = setTimeout(save, delay)
    // A write still waiting must not keep the process alive on its own.
    pendingWrite.unref?.()
  }

  return {
    register(path: string): void {
      if (!isAttachablePath(path)) return
      const current = load()
      if ([...current].at(-1) === path) return
      // Re-attaching moves a path to the newest end, so the cap drops the stalest.
      current.delete(path)
      current.add(path)
      while (current.size > limit) current.delete(current.values().next().value as string)
      scheduleSave()
    },
    has(path: string): boolean {
      return load().has(path)
    },
    /** Write a change still waiting, now. */
    flush(): void {
      if (!pendingWrite) return
      clearTimeout(pendingWrite)
      save()
    },
  }
}

export type AttachedFileRegistry = ReturnType<typeof createAttachedFileRegistry>

/** The slice of Electron's `NativeImage` a thumbnail is read through. */
type ThumbnailImage = { isEmpty(): boolean; toDataURL(): string }

export type AttachedFileThumbnailDeps = {
  platform: NodeJS.Platform
  createThumbnail(path: string, size: { width: number; height: number }): Promise<ThumbnailImage>
  timeoutMs?: number
}

/**
 * Thumbnails by path, size and modification time, least recently used out.
 * A failure is cached as `null` like a success, so a file Quick Look cannot
 * draw is not asked about on every render; a changed file is a new key.
 *
 * At most `THUMBNAIL_CONCURRENCY` requests are with the system at once, and a
 * request holds its place until the system has actually answered it, not
 * until the card stopped waiting: a timed-out request is still a reader at
 * work in Quick Look or the shell, and letting the next one start beside it
 * would let a drop of slow files pile readers up without bound.
 *
 * Windows: Electron's typings promise only a `Promise`, and do not say where
 * the shell's thumbnail handler runs. If it runs on the calling thread, as
 * the shell's own `IShellItemImageFactory` does, a slow handler blocks main
 * for as long as it takes and the timeout cannot cut it short — it only
 * settles the card once main is free again. That is why a network path is
 * never handed to it there (a share that does not answer is the slow case
 * that matters), along with any file over the size limit.
 */
export function createAttachedFileThumbnails(deps: AttachedFileThumbnailDeps) {
  const cache = new Map<string, string | null>()
  const inFlight = new Map<string, Promise<string | null>>()
  const waiting: (() => void)[] = []
  let running = 0
  const supported = deps.platform === 'darwin' || deps.platform === 'win32'

  async function acquire(): Promise<void> {
    while (running >= THUMBNAIL_CONCURRENCY) await new Promise<void>((resolve) => waiting.push(resolve))
    running += 1
  }

  function release(): void {
    running -= 1
    waiting.shift()?.()
  }

  async function draw(path: string): Promise<string | null> {
    await acquire()
    let request: Promise<ThumbnailImage>
    try {
      request = deps.createThumbnail(path, { width: THUMBNAIL_SIZE, height: THUMBNAIL_SIZE })
    } catch {
      release()
      return null
    }
    // The place is given back when the system answers, however long after the
    // card has stopped waiting that is.
    void request.then(release, release)
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), deps.timeoutMs ?? THUMBNAIL_TIMEOUT_MS)
    })
    try {
      const image = await Promise.race([request, timeout])
      return image && !image.isEmpty() ? image.toDataURL() : null
    } catch {
      return null
    } finally {
      clearTimeout(timer)
    }
  }

  return {
    async thumbnail(path: string, file: { size: number; mtimeMs: number }): Promise<string | null> {
      if (!supported || file.size > MAX_THUMBNAIL_SOURCE_BYTES || isNetworkPath(path, deps.platform)) return null
      const key = `${path}\0${file.size}\0${file.mtimeMs}`
      if (cache.has(key)) {
        const hit = cache.get(key) ?? null
        cache.delete(key)
        cache.set(key, hit)
        return hit
      }
      const pending = inFlight.get(key)
      if (pending) return pending
      const next = draw(path).then((url) => {
        inFlight.delete(key)
        cache.set(key, url)
        while (cache.size > MAX_CACHED_THUMBNAILS) cache.delete(cache.keys().next().value as string)
        return url
      })
      inFlight.set(key, next)
      return next
    },
  }
}

export type AttachedFileThumbnails = ReturnType<typeof createAttachedFileThumbnails>

export type AttachedFilesDeps = {
  registry: AttachedFileRegistry
  thumbnails: AttachedFileThumbnails
  platform: NodeJS.Platform
  openPath(path: string): Promise<string>
  /** A new place of Studio's own for a file by this name. */
  placeFile(name: string): { path: string }
}

// Where a refused file can still be found, in the platform's own words.
function fileManagerName(platform: NodeJS.Platform): string {
  if (platform === 'darwin') return copy.main.attachedFiles.finder
  if (platform === 'win32') return copy.main.attachedFiles.fileExplorer
  return copy.main.attachedFiles.yourFileManager
}

function fileName(path: string): string {
  return path.split(/[\\/]/).pop() || path
}

/** What a card shows for a path this computer did not attach: its name, and nothing read off a disk. */
const UNKNOWN: AttachedFilePreview = { kind: 'unknown', thumbnailDataUrl: null, openable: false }

export function createAttachedFiles(deps: AttachedFilesDeps) {
  return {
    register(path: unknown): void {
      if (isAttachablePath(path)) deps.registry.register(path)
    },

    /**
     * A long paste as a file of its own, attached: its path. Kept as a file
     * that a device sends is, for as long as a chat that it was sent in is.
     */
    async writePastedText(text: unknown): Promise<string> {
      if (typeof text !== 'string' || Buffer.byteLength(text) > MAX_ATTACHED_FILE_READ_BYTES)
        throw new Error(copy.main.attachedFiles.thatPasteIsTooLarge)
      const { path } = deps.placeFile(PASTED_TEXT_NAME)
      await writeFile(path, text, { mode: 0o600 })
      deps.registry.register(path)
      return path
    },

    async preview(path: unknown): Promise<AttachedFilePreview> {
      if (!isAttachablePath(path)) return { kind: 'missing', thumbnailDataUrl: null, openable: false }
      // Asked first, before the disk is: a transcript can name any path, and
      // looking at one — a UNC path on Windows above all, where a stat is a
      // connection to that server offering it the person's credentials — is
      // not something a path merely named gets to cause.
      if (!deps.registry.has(path)) return UNKNOWN
      const info = await stat(path).catch(() => null)
      if (!info) return { kind: 'missing', thumbnailDataUrl: null, openable: false }
      // A document package (a Pages file saved as a folder) is the document.
      if (info.isDirectory() && opensAsDocumentPackage(path, deps.platform))
        return { kind: 'file', thumbnailDataUrl: await deps.thumbnails.thumbnail(path, info), openable: true }
      if (info.isDirectory()) return { kind: 'folder', thumbnailDataUrl: null, openable: false }
      if (!info.isFile()) return { kind: 'missing', thumbnailDataUrl: null, openable: false }
      return {
        kind: 'file',
        thumbnailDataUrl: await deps.thumbnails.thumbnail(path, info),
        openable: opensInDefaultApp(path, deps.platform),
      }
    },

    /**
     * An attached file's bytes, for a chat on another machine (a paired
     * desktop's) to take with a message: only a file this computer attached,
     * as `open` is, and no larger than that machine takes.
     */
    async read(path: unknown): Promise<AttachedFileBytes> {
      if (!isAttachablePath(path)) return { ok: false, message: copy.main.attachedFiles.thatIsNotAFile }
      const name = fileName(path)
      if (!deps.registry.has(path)) return { ok: false, message: copy.main.attachedFiles.wasNotAttachedHere(name) }
      const info = await stat(path).catch(() => null)
      if (!info?.isFile()) return { ok: false, message: copy.main.attachedFiles.isNotAFileThis(name) }
      if (info.size > MAX_ATTACHED_FILE_READ_BYTES)
        return { ok: false, message: copy.main.attachedFiles.isLargerThan25MB(name) }
      const bytes = await readFile(path).catch(() => null)
      return bytes
        ? { ok: true, name, dataBase64: bytes.toString('base64') }
        : { ok: false, message: copy.main.attachedFiles.couldNotBeRead(name) }
    },

    /** Opens an attached file in its default app; throws, in words, when it may not or did not. */
    async open(path: unknown): Promise<void> {
      if (!isAttachablePath(path)) throw new Error(copy.main.attachedFiles.thatIsNotAFile2)
      const name = fileName(path)
      if (!deps.registry.has(path)) {
        throw new Error(copy.main.attachedFiles.wasNotAttachedHereSo(name, fileManagerName(deps.platform)))
      }
      const refuse = () => new Error(copy.main.attachedFiles.isNotAKindOf(name, fileManagerName(deps.platform)))
      if (!opensInDefaultApp(path, deps.platform)) throw refuse()
      const info = await stat(path).catch(() => null)
      if (!info) throw new Error(copy.main.attachedFiles.isNoLongerThere(name))
      const documentPackage = info.isDirectory() && opensAsDocumentPackage(path, deps.platform)
      if (!info.isFile() && !documentPackage) throw new Error(copy.main.attachedFiles.isNotAFile(name))
      // A link opens what it points at, so that is what is judged.
      const target = await realpath(path).catch(() => path)
      if (!opensInDefaultApp(target, deps.platform)) throw refuse()
      if (documentPackage && !opensAsDocumentPackage(target, deps.platform)) throw refuse()
      // `openPath` reports failure by resolving with the message, not by throwing.
      const failure = await deps.openPath(target)
      if (failure) throw new Error(failure)
    },
  }
}

export type AttachedFiles = ReturnType<typeof createAttachedFiles>
