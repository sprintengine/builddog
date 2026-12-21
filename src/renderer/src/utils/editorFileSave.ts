import { textHash } from '../../../shared/text-hash'
import { useWorkspaceStore } from '../store/workspaceStore'
import { getEditorBuffer, getEditorDiskBaseline, hasEditorBuffer, setEditorDiskBaseline } from './editorBuffers'
import { readFileOnDisk, unseenDiskContent } from './editorDiskSync'
import { isImageFile } from './files'
import { editorFilesApi, isServerDocument } from './serverDocuments'
import { workspaceWorkingRoot } from './workspaceWorktree'

// Saving an open file of a chat's editor: what ⌘S in the editor pane does,
// and what popping out a file with unsaved edits does first. The caller shows
// the outcome; this only writes.

type OpenFileToSave = { path: string; name: string; content?: string; language?: string; isDirty: boolean }

export type EditorFileSave =
  /** Nothing to write: the buffer is clean, an image, or was never read. */
  | { kind: 'nothing' }
  /** Written. `text` is what a save hook wrote instead, when it changed it. */
  | { kind: 'saved'; content: string; text?: string }
  /** The file changed on disk since the tab read it, and the person kept that version. */
  | { kind: 'kept-disk'; content: string }
  /** An extension's save hook refused it, or the chat's server holds a newer version. */
  | { kind: 'refused'; message: string }

const codeOf = (error: unknown): unknown => (error as { code?: unknown } | null)?.code

/**
 * Write an open file's unsaved edits to disk. A version on disk that the tab
 * never showed is not written over without `confirmOverwrite` saying so.
 * Any other failure to write is thrown.
 *
 * The write is conditional on the file as the tab last read or wrote it, and
 * the Studio that holds the file checks that beside it (`ifTextHash`), so a
 * save costs one round trip to a machine across a network, and nothing can
 * change the file between the check and the write. Only when that Studio
 * says the file changed is it read again, to ask the person.
 */
export async function saveOpenEditorFile(
  workspaceId: string,
  file: OpenFileToSave,
  confirmOverwrite: (fileName: string) => Promise<boolean>,
): Promise<EditorFileSave> {
  if (isImageFile(file.path || file.name)) return { kind: 'nothing' }
  // A clean buffer is what was read off disk, and by now perhaps older than
  // what is there: an agent may have rewritten the file since. Writing it
  // back would put the old version over theirs, so a clean file is not saved.
  if (!file.isDirty) return { kind: 'nothing' }
  if (!hasEditorBuffer(workspaceId, file.path) && typeof file.content !== 'string') return { kind: 'nothing' }
  const files = editorFilesApi(workspaceId)
  const content = getEditorBuffer(workspaceId, file.path, file.content ?? '')
  const baseline = getEditorDiskBaseline(workspaceId, file.path)
  // A file from a chat's server is saved there on its own condition
  // (`serverDocuments.ts`): it is read first, as it always was.
  const fromServer = isServerDocument(workspaceId, file.path)
  const workspace = useWorkspaceStore.getState().workspaces.find((candidate) => candidate.id === workspaceId)
  // The project's folders, so the save does not follow a link out of them.
  const roots = workspace
    ? [workspace.folderPath, workspaceWorkingRoot(workspace)].filter((root): root is string => !!root)
    : []

  const write = async (ifTextHash: string | undefined): Promise<EditorFileSave> => {
    // The baseline moves before the write, so the watch event that the write
    // itself causes reads as this tab's own save and not as someone's edit.
    const previousBaseline = getEditorDiskBaseline(workspaceId, file.path)
    setEditorDiskBaseline(workspaceId, file.path, content)
    try {
      // A save the person made: the Studio that holds the file runs its
      // extensions' save hooks, which may change what is written or refuse it.
      const written = await files.writefile(file.path, content, {
        roots,
        save: { workspaceId, ...(file.language ? { languageId: file.language } : {}) },
        ...(ifTextHash === undefined ? {} : { ifTextHash }),
      })
      return { kind: 'saved', content, ...(written.text !== undefined ? { text: written.text } : {}) }
    } catch (error) {
      if (previousBaseline !== undefined) setEditorDiskBaseline(workspaceId, file.path, previousBaseline)
      throw error
    }
  }
  const refusedOr = (error: unknown): EditorFileSave => {
    // Refused by an extension's save hook, or because the file changed since
    // it was read: on the chat's server, or again while the person was asked.
    const code = codeOf(error)
    if (code === 'refused_by_extension' || code === 'conflict')
      return { kind: 'refused', message: (error as Error).message }
    throw error
  }

  // The usual save: one write, on the condition that the file is still what
  // the tab last read. A tab that never read it has no condition to give.
  if (!fromServer) {
    try {
      return await write(baseline === undefined ? undefined : textHash(baseline))
    } catch (error) {
      if (codeOf(error) !== 'conflict') return refusedOr(error)
    }
  }

  // The file changed since the tab read it, which the watch has not said yet,
  // or cannot say: it is read now, and not written over without asking.
  const disk = await readFileOnDisk(files, file.path)
  const unseen = unseenDiskContent(disk, getEditorDiskBaseline(workspaceId, file.path), content)
  if (unseen !== null && !(await confirmOverwrite(file.name))) return { kind: 'kept-disk', content: unseen }
  try {
    // Written over only the version the person was shown: one that changed
    // again while they were asked is refused, not replaced.
    if (fromServer) return await write(undefined)
    return await write(disk.kind === 'content' ? textHash(disk.content) : undefined)
  } catch (error) {
    return refusedOr(error)
  }
}
