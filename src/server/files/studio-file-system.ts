import { isUtf8 } from 'node:buffer'
import { existsSync } from 'node:fs'
import { lstat, mkdir, readFile, readdir, realpath, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'

import type {
  ContentSearchResult,
  FileWatchEvent,
  ProjectLogo,
  StudioCopyConflict,
  StudioDirectoryEntry,
  StudioFileSearchResult,
  StudioListedFolder,
  StudioPathStat,
  WorkspaceFolderCheckResult,
} from '../../../packages/studio-protocol/src/public'
import { STUDIO_MAX_LISTED_FOLDERS } from '../../../packages/studio-protocol/src/public'
import { imageBytesOf, safeImageStem, writeAttachmentImageFile } from '../../main/attachment-image-file'
import { writeCaptureFile } from '../../main/browser/capture-file'
import { copyConfined, moveConfined, realFolderPath, writeConfinedFile } from '../../main/confined-file'
import { resolveEditorSaveTarget } from '../../main/editor-save-target'
import { getUniqueCopyPath } from '../../main/filesystem-copy'
import { createFilesystemReadHandlers } from '../../main/filesystem-read'
import type { FileSearchRequest } from '../../main/filesystem-search'
import { isMissingPathError, pathExists } from '../../main/filesystem-workspace'
import { gitRepoRootFor } from '../../main/git-repo-root'
import type { ProjectLogoIo } from '../../main/project-logo'
import { ensureWorkspaceStoreDir } from '../../main/workspace-store'
import { getWatchHub, type WatchHub } from '../../main/workspace-watch-hub'
import { imageWithinDecodeLimits } from '../../shared/image-dimensions'
import { copy as appCopy } from '../../shared/copy'

// The files on this Studio's machine, by absolute path: what the protocol's
// `files.*` methods by path and the `files.watchPath` stream do here
// (`file-system.ts` in the protocol). The core builds one for every server,
// so a desktop, a WSL distribution's server and an SSH machine's server each
// answer for their own disk. It holds no rule about who asks: the router's
// handlers (`rpc/studio-file-system.ts`) resolve and hold a path before any
// call here, and an owner's own path reaches it as written.
//
// What only a desktop's shell can do is handed in: moving a file to the
// Trash, and decoding a picture to shrink a logo. A Studio without them says
// so for the Trash and serves a logo at its own bytes.

/** What the shell around a Studio adds to its files, where it has them. */
export type StudioFileSystemShell = {
  /** Move a file or folder to this machine's Trash. */
  trash?: (path: string) => Promise<void>
  /** Read a project's logo, with the shell's image codec to shrink one. */
  projectLogoIo?: ProjectLogoIo
  /** Where a new project's folder goes by default, as the shell names this machine's Documents. */
  defaultWorkspaceParent?: () => string | null
}

export type StudioFileSystemOptions = StudioFileSystemShell & {
  /** The folders a client held to known folders may read in: the workspaces' and Studio's stores of what chats sent. */
  readableRoots(): readonly string[] | Promise<readonly string[]>
  /** The folders such a client may change: the workspaces' own. */
  writableRoots(): readonly string[] | Promise<readonly string[]>
  /** Injectable for tests; the process-wide hub otherwise. */
  watchHub?: WatchHub
}

export type StudioFileSystemWatch = { ok: true; dispose(): void } | { ok: false; message: string }

export type StudioFileSystem = {
  readableRoots(): Promise<readonly string[]>
  writableRoots(): Promise<readonly string[]>
  listDirectory(path: string): Promise<StudioDirectoryEntry[]>
  /**
   * The folders inside a folder, with `~` read as the home folder: its full
   * path, and each folder's name with whether it is a git repository. Throws
   * for a folder that is not there or cannot be read.
   */
  listFolders(path: string): Promise<{ path: string; folders: StudioListedFolder[]; truncated?: true }>
  /** `confined`: `path` is a real path checked to be inside a folder; a link put there since is not followed. */
  readText(path: string, options?: { confined?: boolean }): Promise<string>
  /** `purpose: 'attach'`: read to be attached to a message, under the attachment's ceiling rather than the preview's. `'play'`: a video or a sound, and no picture. */
  readImage(path: string, options?: { purpose?: 'attach' | 'play' }): Promise<string>
  exists(path: string): Promise<boolean>
  stat(path: string): Promise<StudioPathStat>
  checkWorkspaceFolder(path: string): Promise<WorkspaceFolderCheckResult>
  projectLogo(folderPath: string): Promise<ProjectLogo | null>
  projectIcon(path: string): Promise<ProjectLogo | null>
  repoRoot(folderPath: string, hostId?: string): Promise<string | null>
  /** Search by file name; a newer search in the same slot (and channel) ends the one before. */
  searchFiles(slot: number, input: FileSearchRequest): Promise<StudioFileSearchResult>
  cancelFileSearch(slot: number, channel?: string): void
  searchContent(slot: number, input: { rootPath: string; query: string; limit?: number }): Promise<ContentSearchResult>
  cancelContentSearch(slot: number): void
  /** A connection went: its searches end. */
  releaseSlot(slot: number): void
  defaultWorkspaceParent(): string | null
  /** `owner`: the owner naming any path, who saves a file with a second name (a hard link) too. */
  writeText(path: string, text: string, roots: readonly string[], owner: boolean): Promise<void>
  saveDroppedImage(input: { mediaType: string; dataBase64: string }): Promise<string>
  /** A picture taken in the browser pane, into the store of the project that `folderPath` is in. */
  saveCapture(folderPath: string, name: string, input: { mediaType: string; dataBase64: string }): Promise<string>
  createFile(parentPath: string, name: string): Promise<string>
  createDirectory(parentPath: string, name: string, existing?: 'keep'): Promise<string>
  /**
   * `owner`, here and below: the owner naming any path, whose paths are
   * taken as written. Anyone else's are the real paths the router checked.
   */
  rename(path: string, name: string, owner: boolean): Promise<string>
  copy(path: string, toFolder: string, onConflict: StudioCopyConflict, owner: boolean): Promise<string>
  move(path: string, toFolder: string, owner: boolean): Promise<string>
  trash(path: string): Promise<void>
  /** Hear changes under a folder until disposed. A folder that is not there is answered so. */
  watch(
    path: string,
    includeIgnored: boolean,
    listener: (event: FileWatchEvent) => void,
  ): Promise<StudioFileSystemWatch>
}

/**
 * One name, never a path: what a rename, a new file or a new folder is
 * called stays in the folder it was made in. Refused with words a person
 * can act on.
 */
export function normalizeEntryName(rawName: string): string {
  if (/[. ]$/u.test(rawName)) throw new Error(appCopy.server.files.studioFileSystem.fileAndFolderNamesCannot)
  const name = rawName.trim()
  if (!name || name === '.' || name === '..' || /[/\\]/.test(name))
    throw new Error(appCopy.server.files.studioFileSystem.enterAValidFileOr)
  if (/[\u0000-\u001f<>:"|?*]/u.test(name))
    throw new Error(appCopy.server.files.studioFileSystem.fileAndFolderNamesCannot2)
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/iu.test(name))
    throw new Error(appCopy.server.files.studioFileSystem.thatFileOrFolderName)
  return name
}

function isInsideOrEqual(childPath: string, parentPath: string): boolean {
  const rel = relative(resolve(parentPath), resolve(childPath))
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

/** A project logo's reads with no image codec: a picture too large to show as it is is not shrunk but refused by the guard. */
export function plainProjectLogoIo(): ProjectLogoIo {
  return {
    async readdir(dirPath: string): Promise<string[]> {
      const entries = await readdir(dirPath, { withFileTypes: true })
      return entries.filter((entry) => !entry.isDirectory()).map((entry) => entry.name)
    },
    async stat(filePath: string) {
      const stats = await stat(filePath)
      return { isFile: stats.isFile(), size: stats.size, mtimeMs: stats.mtimeMs }
    },
    readFile,
    realpath,
    async downscaleRaster(bytes: Buffer, mimeType: string) {
      if (!imageWithinDecodeLimits(bytes)) throw new Error(appCopy.server.files.studioFileSystem.thatPictureIsTooLarge)
      return { bytes, mimeType }
    },
    join,
  }
}

function defaultParent(): string | null {
  const home = homedir()
  if (!home) return null
  // not-copy: The name of a folder in the home directory, which code looks for on disk.
  const documents = join(home, 'Documents')
  return existsSync(documents) ? documents : home
}

/** How many of a folder's entries are looked at together while its folders are listed. */
const FOLDER_LISTING_BATCH = 64

/** Each item's answer, in order, asking a batch at a time so a large folder does not open every entry at once. */
async function inBatches<T, R>(items: readonly T[], work: (item: T) => Promise<R>): Promise<R[]> {
  const answers: R[] = []
  for (let at = 0; at < items.length; at += FOLDER_LISTING_BATCH)
    answers.push(...(await Promise.all(items.slice(at, at + FOLDER_LISTING_BATCH).map(work))))
  return answers
}

/**
 * The folders inside `path`, in name order, each marked when it holds a
 * `.git` (a repository, or a worktree of one). `~` and `~/…` are the home
 * folder. A link is listed when it leads to a folder. The mark costs one
 * look per folder on this disk and nothing more on the wire.
 */
export async function listFoldersIn(
  path: string,
  home: string = homedir(),
): Promise<{ path: string; folders: StudioListedFolder[]; truncated?: true }> {
  const expanded = path === '~' ? home : /^~[\\/]/u.test(path) ? join(home, path.slice(2)) : path
  // not-copy: Only a broken caller sends a path that is not a full one; the router answers it as not there.
  if (!isAbsolute(expanded)) throw new Error('A folder is listed by its full path.')
  const folder = resolve(expanded)
  const entries = await readdir(folder, { withFileTypes: true })
  const names = (
    await inBatches(entries, async (entry) => {
      if (entry.isDirectory()) return entry.name
      if (!entry.isSymbolicLink()) return null
      const target = await stat(join(folder, entry.name)).catch(() => null)
      return target?.isDirectory() ? entry.name : null
    })
  )
    .filter((name): name is string => name !== null)
    .sort((a, b) => a.localeCompare(b))
  const listed = names.slice(0, STUDIO_MAX_LISTED_FOLDERS)
  const folders = await inBatches(listed, async (name): Promise<StudioListedFolder> =>
    (await lstat(join(folder, name, '.git')).then(
      () => true,
      () => false,
    ))
      ? { name, repository: true }
      : { name },
  )
  return { path: folder, folders, ...(names.length > listed.length ? { truncated: true as const } : {}) }
}

// The searches load on first use: they bring packages (an ignore-file parser)
// that a server bundle loads from beside it, and a server checks what it
// needs before it loads anything else.
const searches = () => import('../../main/filesystem-search')

export function createStudioFileSystem(options: StudioFileSystemOptions): StudioFileSystem {
  const reads = createFilesystemReadHandlers({ projectLogoIo: options.projectLogoIo ?? plainProjectLogoIo() })
  const hub = options.watchHub ?? getWatchHub()

  return {
    readableRoots: async () => [...(await options.readableRoots())],
    writableRoots: async () => [...(await options.writableRoots())],
    listDirectory: (path) => reads.readDirectory(path),
    listFolders: (path) => listFoldersIn(path),
    readText: (path, readOptions) => reads.readTextFile(path, readOptions),
    readImage: (path, readOptions) => reads.readImageDataUrl(path, readOptions),
    exists: (path) => pathExists(path),
    stat: (path) => reads.statPath(path),
    checkWorkspaceFolder: (path) => reads.checkWorkspaceFolder(path),
    projectLogo: (folderPath) => reads.detectProjectLogo(folderPath),
    projectIcon: (path) => reads.readProjectIconFile(path),
    repoRoot: (folderPath, hostId) => gitRepoRootFor(folderPath, hostId),
    searchFiles: async (slot, input) => (await searches()).searchFiles(slot, input),
    cancelFileSearch: (slot, channel) => void searches().then((search) => search.cancelActiveFileSearch(slot, channel)),
    searchContent: async (slot, input) => (await searches()).searchContent(slot, input),
    cancelContentSearch: (slot) => void searches().then((search) => search.cancelActiveContentSearch(slot)),
    releaseSlot: (slot) =>
      void searches().then((search) => {
        search.cancelAllFileSearches(slot)
        search.cancelActiveContentSearch(slot)
      }),
    defaultWorkspaceParent: () => (options.defaultWorkspaceParent ?? defaultParent)(),

    // Writes go to the real path checked and never through a link put there
    // after the check (`writeConfinedFile`). A file with a second name is
    // saved for the owner, who may name any file anyway; a client held to
    // known folders is refused it, as the second name may be outside them.
    // A file that is not UTF-8 was read with its other letters lost, so
    // saving that text would lose them on the disk too.
    async writeText(path, text, roots, owner) {
      const target = await resolveEditorSaveTarget(path, roots)
      const current = await readFile(target).catch(() => null)
      if (current && !isUtf8(current)) throw new Error(appCopy.server.files.studioFileSystem.olderTextEncoding)
      await writeConfinedFile(target, text, owner ? { hardLinks: 'allow' } : {})
    },
    saveDroppedImage: (input) => writeAttachmentImageFile(input, 'pasted'),
    async saveCapture(folderPath, name, input) {
      const { bytes, extension } = imageBytesOf(input)
      if (!(await stat(folderPath)).isDirectory())
        throw new Error(appCopy.server.files.studioFileSystem.thatFolderIsNotThere)
      const directory = await ensureWorkspaceStoreDir(folderPath, 'browser')
      return writeCaptureFile(directory, safeImageStem(name, 'screenshot'), bytes, new Date(), extension)
    },
    async createFile(parentPath, name) {
      const entryName = normalizeEntryName(name)
      await writeConfinedFile(join(await realpath(parentPath), entryName), '', { exclusive: true })
      return join(parentPath, entryName)
    },
    async createDirectory(parentPath, name, existing) {
      const dirPath = join(parentPath, normalizeEntryName(name))
      await mkdir(dirPath, existing === 'keep' ? { recursive: true } : {})
      return dirPath
    },
    // Renames, copies and moves go between the real paths checked, and never
    // through a folder or file swapped for a link after the check
    // (`moveConfined`, `copyConfined`). The owner's paths are as written:
    // their folders are made real here, which for anyone else would follow a
    // link put there since.
    async rename(sourcePath, nextName, owner) {
      const name = normalizeEntryName(nextName)
      const targetPath = join(dirname(sourcePath), name)
      if (targetPath === sourcePath) return targetPath
      if (await pathExists(targetPath)) throw new Error(appCopy.server.files.studioFileSystem.aFileOrFolderNamed(name))
      const from = owner ? await realFolderPath(sourcePath) : sourcePath
      await moveConfined(from, join(dirname(from), name))
      return targetPath
    },
    async copy(sourcePath, toFolder, onConflict, owner) {
      const sourceName = basename(sourcePath)
      const from = owner ? await realFolderPath(sourcePath) : sourcePath
      const into = owner ? await realpath(toFolder) : toFolder
      const hardLinks = owner ? 'allow' : 'refuse'
      // A folder copied into itself would copy its own copy without end, and a
      // file or folder copied over itself would be emptied before it is read.
      if (isInsideOrEqual(into, from) || join(into, sourceName) === from)
        throw new Error(appCopy.server.files.studioFileSystem.cannotCopyAFileOr)
      if (onConflict === 'rename') {
        const destinationPath = await getUniqueCopyPath(toFolder, sourceName, sourcePath, pathExists)
        await copyConfined(from, join(into, basename(destinationPath)), { hardLinks })
        return destinationPath
      }
      const destinationPath = join(toFolder, sourceName)
      const overwrite = onConflict === 'overwrite'
      if (!overwrite && (await pathExists(destinationPath)))
        throw new Error(appCopy.server.files.studioFileSystem.aFileOrFolderNamed(sourceName))
      await copyConfined(from, join(into, sourceName), { overwrite, hardLinks })
      return destinationPath
    },
    async move(sourcePath, toFolder, owner) {
      if (isInsideOrEqual(toFolder, sourcePath))
        throw new Error(appCopy.server.files.studioFileSystem.cannotMoveAFileOr)
      const sourceName = basename(sourcePath)
      const destinationPath = join(toFolder, sourceName)
      if (destinationPath === sourcePath) return sourcePath
      if (await pathExists(destinationPath))
        throw new Error(appCopy.server.files.studioFileSystem.aFileOrFolderNamed(sourceName))
      const from = owner ? await realFolderPath(sourcePath) : sourcePath
      const into = owner ? await realpath(toFolder) : toFolder
      await moveConfined(from, join(into, sourceName))
      return destinationPath
    },
    async trash(path) {
      if (!options.trash) throw new Error(appCopy.server.files.studioFileSystem.thisBuildDogCannotReachA)
      await options.trash(path)
    },

    async watch(path, includeIgnored, listener) {
      if (!(await pathExists(path)))
        return { ok: false, message: appCopy.server.files.studioFileSystem.thatFolderIsNotThere }
      try {
        const subscription = hub.subscribe(path, listener, { includeIgnored })
        return { ok: true, dispose: () => subscription.close() }
      } catch (error) {
        if (isMissingPathError(error))
          return { ok: false, message: appCopy.server.files.studioFileSystem.thatFolderIsNotThere }
        throw error
      }
    },
  }
}
