import {
  STUDIO_CAPTURE_UPLOADS_CAPABILITY,
  STUDIO_FILE_SYSTEM_CAPABILITY,
  STUDIO_FILES_CAPABILITY,
  STUDIO_UPLOAD_CHUNK_BYTES,
  type ContentSearchResult,
  type StudioEditorSave,
  type FileWatchEvent,
  type ProjectLogo,
  type StudioCapability,
  type StudioFileSearchResult,
  type StudioMethod,
  type StudioMethodParams,
  type StudioMethodResult,
  type StudioPathStat,
  type WorkspaceFolderCheckResult,
} from '../../../../packages/studio-protocol/src/public'
import { isMachinePath, plainPathOf } from '../../../shared/machine-paths'
import { followWindowStudioPush } from './windowStudioPush'
import { askStudioAtPath, askStudioOfPaths, followMachinePush } from './paneStudio'
import { watchWindowStudio, windowStudioState } from './windowStudioClient'
import { uploadInPieces } from './uploadInPieces'
import { copy } from '../../../shared/copy'

// The window's way to the files on its Studio's machine: the Studio protocol's
// `files.*` methods by path and the `files.watchPath` stream, over the
// window's own connection, as every other client reaches them. A path on an
// SSH machine or a paired desktop is asked of that machine's own Studio
// (`paneStudio.ts`), and its changes are heard from there. The Files
// pane, the editor, the diff view, the previews, the palette, the aux windows
// and a new project's checks call these. The members keep the names the
// window has always called them by, so a caller changes only where it
// imports them from.
//
// What stays the shell's own is not here: revealing a file in the system's
// file manager, opening one in another app, and the folder and icon pickers
// (`window.api`).

export type FilesApi = {
  readdir(path: string): Promise<Array<{ name: string; isDir: boolean }>>
  searchFiles(
    rootPath: string,
    query: string,
    options?: { limit?: number; purpose?: 'mention'; channel?: string; recentAt?: Record<string, number> },
  ): Promise<StudioFileSearchResult>
  searchContent(rootPath: string, query: string, options?: { limit?: number }): Promise<ContentSearchResult>
  cancelContentSearch(): Promise<void>
  cancelFileSearch(channel?: string): Promise<void>
  readfile(path: string): Promise<string>
  /** `purpose: 'attach'`: read to be attached to a message, under the attachment's ceiling rather than the preview's. */
  readImageDataUrl(path: string, options?: { purpose?: 'attach' }): Promise<string>
  pathExists(path: string): Promise<boolean>
  statPath(path: string): Promise<StudioPathStat>
  checkWorkspaceFolder(path: string): Promise<WorkspaceFolderCheckResult>
  detectProjectLogo(folderPath: string): Promise<ProjectLogo | null>
  readProjectIconFile(filePath: string): Promise<ProjectLogo | null>
  /**
   * `roots` are the folders of the project the file was opened in: a save
   * there does not write through a link out of them. `save` is a save the
   * person made in an editor: the Studio that holds the file runs its
   * extensions' `editor.save.before` hooks, and the
   * answer's `text` is what was written when a hook changed it. A hook's
   * refusal rejects with code `refused_by_extension`. `ifTextHash` writes only
   * over the file as last read (`textHash` of that text): one changed since,
   * or gone, is left as it is, and the write rejects with code `conflict`.
   */
  writefile(
    path: string,
    content: string,
    options?: { roots?: readonly string[]; save?: StudioEditorSave; ifTextHash?: string },
  ): Promise<{ text?: string }>
  saveDroppedImage(input: { mediaType: string; dataBase64: string }): Promise<string>
  /** A picture taken in the browser pane, kept with the project's others on the folder's own machine. */
  saveCapture(folderPath: string, input: { name: string; dataBase64: string }): Promise<string>
  createFile(parentDir: string, name: string): Promise<string>
  createDir(parentDir: string, name: string): Promise<string>
  /** As `createDir`, but a folder already there (and any missing parents) is fine. */
  ensureDir(parentDir: string, name: string): Promise<string>
  renamePath(sourcePath: string, nextName: string): Promise<string>
  movePath(sourcePath: string, destinationDir: string): Promise<string>
  /** A copy beside its name's others (`a copy.txt`) in the destination. */
  copyPath(sourcePath: string, destinationDir: string): Promise<string>
  /** A copy under its own name, refused when it is taken unless `overwrite`. */
  copyPathInto(sourcePath: string, destinationDir: string, options?: { overwrite?: boolean }): Promise<string>
  /** To the Trash of the Studio's machine. */
  deletePath(targetPath: string): Promise<void>
  /** Hear changes under a folder; rejects for one that is not there. Resolves to the unsubscriber. */
  watchPath(
    path: string,
    cb: (event: FileWatchEvent) => void,
    options?: { includeIgnored?: boolean },
  ): Promise<() => Promise<void>>
  defaultWorkspaceParentDir(): Promise<string | null>
}

const UNSERVED = copy.studio.files.thisCopyOfBuildDogDoes

function randomId(): string {
  const crypto = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto
  return crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
}

/** Ask the Studio on the machine the path is on: the window's own, or an SSH machine's (`paneStudio.ts`). */
function call<M extends StudioMethod>(
  method: M,
  params: StudioMethodParams<M>,
  capability: StudioCapability = STUDIO_FILE_SYSTEM_CAPABILITY,
): Promise<StudioMethodResult<M>> {
  return askStudioOfPaths(method, params, capability, UNSERVED)
}

const mention = STUDIO_FILES_CAPABILITY
/** The base64 of one upload piece, which fits in a frame with room for the call around it. */
const ONE_PIECE_CHARS = Math.ceil(STUDIO_UPLOAD_CHUNK_BYTES / 3) * 4

export const filesApi: FilesApi = {
  readdir: async (path) => (await call('files.listDirectory', { path })).entries,
  searchFiles: (rootPath, query, options = {}) =>
    call(
      'files.search',
      {
        rootPath,
        query,
        ...(options.limit === undefined ? {} : { limit: options.limit }),
        ...(options.purpose === undefined ? {} : { purpose: options.purpose }),
        ...(options.channel === undefined ? {} : { channel: options.channel }),
        ...(options.recentAt === undefined ? {} : { recentAt: options.recentAt }),
      },
      mention,
    ),
  searchContent: (rootPath, query, options = {}) =>
    call('files.searchContent', { rootPath, query, ...(options.limit === undefined ? {} : { limit: options.limit }) }),
  cancelContentSearch: async () => {
    await call('files.cancelContentSearch', {})
  },
  cancelFileSearch: async (channel) => {
    await call('files.cancelSearch', channel === undefined ? {} : { channel }, mention)
  },
  readfile: async (path) => (await call('files.readText', { path })).text,
  readImageDataUrl: async (path, options = {}) =>
    (await call('files.readImage', { path, ...(options.purpose ? { purpose: options.purpose } : {}) }, mention))
      .dataUrl,
  pathExists: async (path) => (await call('files.exists', { path })).exists,
  statPath: async (path) => (await call('files.stat', { path }, mention)).stat as StudioPathStat,
  checkWorkspaceFolder: (path) => call('files.checkWorkspaceFolder', { path }),
  detectProjectLogo: async (folderPath) => (await call('files.projectLogo', { folderPath })).logo,
  readProjectIconFile: async (path) => (await call('files.projectIcon', { path })).logo,
  writefile: async (path, text, options = {}) => {
    const written = await call('files.writeText', {
      commandId: randomId(),
      path,
      text,
      ...(options.roots === undefined ? {} : { roots: [...options.roots] }),
      ...(options.save ? { save: options.save } : {}),
      ...(options.ifTextHash === undefined ? {} : { ifTextHash: options.ifTextHash }),
    })
    return written.text === undefined ? {} : { text: written.text }
  },
  saveDroppedImage: async (input) =>
    (
      await call('files.saveDroppedImage', {
        commandId: randomId(),
        mediaType: input.mediaType,
        dataBase64: input.dataBase64,
      })
    ).path,
  saveCapture: async (folderPath, input) => {
    const capture = { commandId: randomId(), folderPath, name: input.name, mediaType: 'image/png' }
    // One that fits in a piece goes with the call, which every BuildDog takes.
    // A larger one would not fit in a frame, so it is sent up in pieces first.
    if (input.dataBase64.length <= ONE_PIECE_CHARS)
      return (await call('files.saveDroppedImage', { ...capture, dataBase64: input.dataBase64 })).path
    const uploadId = await uploadInPieces(
      (method, params) => askStudioAtPath(folderPath, method, params, STUDIO_CAPTURE_UPLOADS_CAPABILITY, UNSERVED),
      { mediaType: capture.mediaType, name: input.name, dataBase64: input.dataBase64 },
      'attachment',
    )
    return (await call('files.saveDroppedImage', { ...capture, uploadId }, STUDIO_CAPTURE_UPLOADS_CAPABILITY)).path
  },
  createFile: async (parentPath, name) =>
    (await call('files.createFile', { commandId: randomId(), parentPath, name })).path,
  createDir: async (parentPath, name) =>
    (await call('files.createDirectory', { commandId: randomId(), parentPath, name })).path,
  ensureDir: async (parentPath, name) =>
    (await call('files.createDirectory', { commandId: randomId(), parentPath, name, existing: 'keep' })).path,
  renamePath: async (path, name) => (await call('files.rename', { commandId: randomId(), path, name })).path,
  movePath: async (path, toFolder) => (await call('files.move', { commandId: randomId(), path, toFolder })).path,
  copyPath: async (path, toFolder) =>
    (await call('files.copy', { commandId: randomId(), path, toFolder, onConflict: 'rename' })).path,
  copyPathInto: async (path, toFolder, options = {}) =>
    (
      await call('files.copy', {
        commandId: randomId(),
        path,
        toFolder,
        onConflict: options.overwrite === true ? 'overwrite' : 'fail',
      })
    ).path,
  deletePath: async (path) => {
    await call('files.trash', { commandId: randomId(), path })
  },
  watchPath: async (path, cb, options = {}) => {
    const params = { path, ...(options.includeIgnored === true ? { includeIgnored: true } : {}) }
    // A folder on another machine is watched there, by its own Studio. A
    // folder that is not there is refused by that Studio, and its views go on
    // without a watch, as they do here.
    if (isMachinePath(path)) {
      // A Windows desktop names what changed with its own separator: the
      // window's paths for it use forward slashes.
      const windows = plainPathOf(path).includes('\\')
      const stop = followMachinePush({
        path,
        topic: 'files.watchPath',
        params,
        capability: STUDIO_FILE_SYSTEM_CAPABILITY,
        onPayload: (event) =>
          cb(
            windows
              ? {
                  ...event,
                  path: event.path?.replace(/\\/gu, '/') ?? null,
                  ...(event.paths ? { paths: event.paths.map((changed) => changed.replace(/\\/gu, '/')) } : {}),
                }
              : event,
          ),
        // Back up, the watcher is told to read everything again, as below.
        onReopen: () => cb({ eventType: 'rename', path: null, paths: [], overflow: true }),
      })
      return async () => stop()
    }
    if (!(await call('files.exists', { path })).exists)
      // not-copy: every caller of watchPath catches this and carries on without a watch, showing nothing.
      throw new Error(`Cannot watch missing path: ${path}`)
    const stop = followWindowStudioPush({
      topic: 'files.watchPath',
      params,
      capability: STUDIO_FILE_SYSTEM_CAPABILITY,
      onPayload: cb,
    })
    // The stream replays nothing: what changed while the window's connection
    // was down is never heard. Back up, the watcher is told to read everything
    // again (`overflow`), as it is for a burst too large to list, so an editor
    // or a tree is not left showing a file as it was.
    const api = typeof window === 'undefined' ? undefined : window.api
    let down = false
    const unwatch = api
      ? watchWindowStudio(api, () => {
          if (windowStudioState(api) !== 'open') down = true
          else if (down) {
            down = false
            cb({ eventType: 'rename', path: null, paths: [], overflow: true })
          }
        })
      : () => undefined
    return async () => {
      unwatch()
      stop()
    }
  },
  defaultWorkspaceParentDir: async () => (await call('files.defaultWorkspaceParent', {})).path,
}
