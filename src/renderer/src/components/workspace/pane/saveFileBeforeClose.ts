import { copy } from '../../../../../shared/copy'
import { errorMessage } from '../../../../../shared/errors'
import type { WorkspaceId } from '../../../../../shared/workspace'
import { showToast } from '../../../store/toastStore'
import { saveOpenEditorFile, type EditorFileSave } from '../../../utils/editorFileSave'
import { overwriteOnDiskConfirmation } from '../../panels/editor/EditorDiskNotice'

/** Asks before a save goes over a copy on disk that changed; null where nothing can ask, which keeps that copy. */
export type AskToOverwrite = ((options: ReturnType<typeof overwriteOnDiskConfirmation>) => Promise<boolean>) | null

/**
 * Saves an open file's unsaved edits, as ⌘S does, before its tab goes. Answers
 * false, for the tab to stay, when it was not saved: the person kept a copy on
 * disk that changed, or the save was refused, which a toast says.
 */
export async function saveFileBeforeClose(
  workspaceId: WorkspaceId,
  file: Parameters<typeof saveOpenEditorFile>[1],
  askToOverwrite: AskToOverwrite,
): Promise<boolean> {
  let saved: EditorFileSave
  try {
    saved = await saveOpenEditorFile(
      workspaceId,
      file,
      async (name) => (await askToOverwrite?.(overwriteOnDiskConfirmation(name))) ?? false,
    )
  } catch (error) {
    saved = { kind: 'refused', message: errorMessage(error) }
  }
  if (saved.kind === 'refused')
    showToast({ tone: 'error', title: copy.store.workspaceStore.wasNotSaved(file.name), description: saved.message })
  return saved.kind !== 'refused' && saved.kind !== 'kept-disk'
}
