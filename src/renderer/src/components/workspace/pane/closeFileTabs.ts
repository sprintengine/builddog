import { copy } from '../../../../../shared/copy'
import type { WorkspaceId } from '../../../../../shared/workspace'
import { hasEditorLeaveGuard, leaveExtensionEditor } from '../../../modules/extension-editors'
import { chatViewOfWorkspace } from '../../../store/windowChatViews'
import { useWorkspaceStore } from '../../../store/workspaceStore'
import type { useConfirmDialog } from '../../ui/ConfirmDialog'
import { saveFileBeforeClose } from './saveFileBeforeClose'

/** What asks; null in a tree without a dialog, where a file with unsaved edits stays open. */
export type CloseFileDialog = Pick<ReturnType<typeof useConfirmDialog>, 'choose' | 'confirm'> | null

/** A tab to close: the file it shows, null for any other tab, and what closes it. */
export type ClosingTab = { path: string | null; close: () => void }

const openFileOf = (workspaceId: WorkspaceId, path: string) =>
  chatViewOfWorkspace(useWorkspaceStore.getState(), workspaceId)?.editorState?.openFiles.find(
    (file) => file.path === path,
  )

const mustAsk = (workspaceId: WorkspaceId, path: string): boolean =>
  hasEditorLeaveGuard(workspaceId, path) || Boolean(openFileOf(workspaceId, path)?.isDirty)

/** Whether the file may close now: its edits are saved, or the person let them go. */
async function mayClose(workspaceId: WorkspaceId, path: string, dialog: CloseFileDialog): Promise<boolean> {
  // An extension's editor hands over the edits it holds, and asks by itself.
  if (hasEditorLeaveGuard(workspaceId, path)) return leaveExtensionEditor(workspaceId, path, 'close')
  const file = openFileOf(workspaceId, path)
  if (!file?.isDirty) return true
  if (!dialog) return false
  const words = copy.extensions.extensionEditorView
  const choice = await dialog.choose({
    title: words.unsavedTitle(file.name),
    body: words.unsavedBody,
    confirmLabel: words.save,
    alternateLabel: words.discard,
    cancelLabel: words.stay,
  })
  if (choice === 'confirm') return saveFileBeforeClose(workspaceId, file, dialog.confirm)
  if (choice !== 'alternate') return false
  useWorkspaceStore.getState().closeFile(workspaceId, path)
  return true
}

/**
 * Closes tabs the way a person closes them. The ones with nothing to lose go
 * at once. Then each file with unsaved edits asks, one after another, and the
 * first that stays open keeps the ones after it open too.
 */
export async function closeTabsAsking(
  workspaceId: WorkspaceId,
  tabs: readonly ClosingTab[],
  dialog: CloseFileDialog,
): Promise<void> {
  const asks = tabs.filter((tab) => tab.path !== null && mustAsk(workspaceId, tab.path))
  for (const tab of tabs) if (!asks.includes(tab)) tab.close()
  for (const tab of asks) {
    if (!(await mayClose(workspaceId, tab.path!, dialog))) return
    tab.close()
  }
}

/** The file that a layout tab shows; null for any other tab. */
export function filePathOfTab(node: { getComponent(): string | undefined; getConfig(): unknown }): string | null {
  if (node.getComponent() !== 'file-editor') return null
  const path = (node.getConfig() as { filePath?: unknown } | undefined)?.filePath
  return typeof path === 'string' && path ? path : null
}
