import { filesApi, type FilesApi } from '../studio/files'
import { copy } from '../../../shared/copy'

// The files that a chat's editor shows from the chat's server, in this
// window's editor pane (`chatEditorShown.ts`). Such a file is not read from
// this computer's disk, even when a file of the same path is here: it is read
// from the chat's server when it is shown, and saved back there, through the
// chat (`fileViews.read` and `fileViews.write`). A save is conditional on the
// file as it was last read, so a file that changed on the server since is not
// written over: the save is refused with the code `conflict`.
//
// Kept for each pane by path, in memory, for as long as the window runs.

/** How a file is read from the chat's server and saved back there. */
export type ServerDocument = {
  read(): Promise<{ text: string; hash: string }>
  write(
    text: string,
    ifMatch: string,
  ): Promise<{ ok: true; hash: string } | { ok: false; conflict: boolean; message?: string }>
}

const documents = new Map<string, { document: ServerDocument; hash: string | null }>()
const keyOf = (workspaceId: string, path: string) => JSON.stringify([workspaceId, path])

/** From now on, the pane's file at `path` is the chat server's. */
export function registerServerDocument(workspaceId: string, path: string, document: ServerDocument): void {
  const key = keyOf(workspaceId, path)
  const kept = documents.get(key)
  documents.set(key, { document, hash: kept?.hash ?? null })
}

export function isServerDocument(workspaceId: string, path: string | null | undefined): boolean {
  return Boolean(path) && documents.has(keyOf(workspaceId, path!))
}

/**
 * A file tab that moves to another pane takes its source with it, as its
 * buffer does (`moveEditorBuffer`): a file from a chat's server is still saved
 * there, and never to a file of the same path on this computer.
 */
export function moveServerDocument(sourceWorkspaceId: string, destWorkspaceId: string, path: string): void {
  const entry = documents.get(keyOf(sourceWorkspaceId, path))
  documents.delete(keyOf(sourceWorkspaceId, path))
  if (entry) documents.set(keyOf(destWorkspaceId, path), entry)
  else documents.delete(keyOf(destWorkspaceId, path))
}

function failed(message: string, code?: string): Error {
  return Object.assign(new Error(message), code ? { code } : {})
}

/**
 * What the editor pane reads and saves its files by: the chat's server for a
 * file that a chat's editor shows from there, this window's files otherwise.
 */
export function editorFilesApi(workspaceId: string): Pick<FilesApi, 'readfile' | 'pathExists' | 'writefile'> {
  return {
    async readfile(path) {
      const entry = documents.get(keyOf(workspaceId, path))
      if (!entry) return filesApi.readfile(path)
      const read = await entry.document.read()
      entry.hash = read.hash
      return read.text
    },
    async pathExists(path) {
      if (!documents.has(keyOf(workspaceId, path))) return filesApi.pathExists(path)
      return true
    },
    async writefile(path, content, options) {
      const entry = documents.get(keyOf(workspaceId, path))
      if (!entry) return filesApi.writefile(path, content, options)
      entry.hash ??= (await entry.document.read()).hash
      const written = await entry.document.write(content, entry.hash)
      if (written.ok) {
        entry.hash = written.hash
        return {}
      }
      if (written.conflict) throw failed(copy.utils.serverDocuments.theFileChangedOnThe, 'conflict')
      throw failed(written.message ?? copy.utils.serverDocuments.theFileCouldNotBeSaved)
    },
  }
}
