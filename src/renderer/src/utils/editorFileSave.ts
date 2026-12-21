import { useWorkspaceStore } from '../store/workspaceStore'
import { getEditorBuffer, getEditorDiskBaseline, hasEditorBuffer, setEditorDiskBaseline } from './editorBuffers'
import { readFileOnDisk, unseenDiskContent } from './editorDiskSync'
import { isImageFile } from './files'
import { editorFilesApi } from './serverDocuments'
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

/**
 * Write an open file's unsaved edits to disk. A version on disk that the tab
 * never showed is not written over without `confirmOverwrite` saying so.
 * Any other failure to write is thrown.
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
  // A file that changed on disk since this tab last read or wrote it, which
  // the watch has not said yet, or cannot say (an SSH machine's folder), is
  // not written over without asking.
  const unseen = unseenDiskContent(
    await readFileOnDisk(editorFilesApi(workspaceId), file.path),
    getEditorDiskBaseline(workspaceId, file.path),
    getEditorBuffer(workspaceId, file.path, file.content ?? ''),
  )
  if (unseen !== null && !(await confirmOverwrite(file.name))) return { kind: 'kept-disk', content: unseen }
  const content = getEditorBuffer(workspaceId, file.path, file.content ?? '')
  // The baseline moves before the write, so the watch event that the write
  // itself causes reads as this tab's own save and not as someone's edit.
  const previousBaseline = getEditorDiskBaseline(workspaceId, file.path)
  setEditorDiskBaseline(workspaceId, file.path, content)
  const workspace = useWorkspaceStore.getState().workspaces.find((candidate) => candidate.id === workspaceId)
  try {
    // The project's folders, so the save does not follow a link out of them.
    const roots = workspace
      ? [workspace.folderPath, workspaceWorkingRoot(workspace)].filter((root): root is string => !!root)
      : []
    // A save the person made: the Studio that holds the file runs its
    // extensions' save hooks, which may change what is written or refuse it.
    const written = await editorFilesApi(workspaceId).writefile(file.path, content, {
      roots,
      save: { workspaceId, ...(file.language ? { languageId: file.language } : {}) },
    })
    return { kind: 'saved', content, ...(written.text !== undefined ? { text: written.text } : {}) }
  } catch (error) {
    if (previousBaseline !== undefined) setEditorDiskBaseline(workspaceId, file.path, previousBaseline)
    // Refused by an extension's save hook, or, for a file read from the
    // chat's server, because it changed there since it was read.
    const code = (error as { code?: unknown } | null)?.code
    if (code === 'refused_by_extension' || code === 'conflict')
      return { kind: 'refused', message: (error as Error).message }
    throw error
  }
}
