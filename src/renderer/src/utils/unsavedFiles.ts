import type { useWorkspaceStore } from '../store/workspaceStore'

/**
 * Edits that no disk holds yet. They live in this window's memory
 * (editorBuffers.ts), so a reload, a closed tab or a quit loses them: while
 * there are any, the window does not go without asking.
 *
 * In a browser the question is the browser's own. The desktop app's main
 * process asks it (src/main/unsaved-files.ts), and names these files in the
 * quit question too, so it hears about them as they change.
 */
let current: readonly string[] = []

function askBeforeLeaving(event: BeforeUnloadEvent): void {
  event.preventDefault()
}

/** The names of the files this window holds unsaved edits of, whenever they change. */
export function setUnsavedFiles(names: readonly string[]): void {
  if (names.length === current.length && names.every((name, index) => name === current[index])) return
  current = names
  // Only while there is something to lose: a page with this listener is left
  // out of the browser's back and forward cache.
  if (names.length > 0) window.addEventListener('beforeunload', askBeforeLeaving)
  else window.removeEventListener('beforeunload', askBeforeLeaving)
  window.api?.setUnsavedFiles?.([...names])
}

/** Follows the editor panes' files, in every chat this window holds. */
export function followUnsavedEditorFiles(store: Pick<typeof useWorkspaceStore, 'getState' | 'subscribe'>): () => void {
  const read = () =>
    setUnsavedFiles(
      store
        .getState()
        .chatViews.flatMap((view) => view.editorState?.openFiles ?? [])
        .filter((file) => file.isDirty)
        .map((file) => file.name),
    )
  read()
  return store.subscribe((state, before) => {
    if (state.chatViews !== before.chatViews) read()
  })
}
